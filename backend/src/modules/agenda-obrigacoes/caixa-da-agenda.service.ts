import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { diaCurto } from '../../common/horario-da-data';
import { SALDO_DEVIDO, SALDO_DO_TITULO } from '../../common/saldo-do-titulo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AvisoAoPresidenteService } from '../contas-a-pagar/aviso-ao-presidente.service';
import { exigirPresidente, linhas, listaPg } from '../contas-a-pagar/contas.comum';
import { FinanceiroService, FORA_DE_PAR_DE_ESTORNO } from '../financeiro/financeiro.service';
import { comMaiuscula, deFora, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { lerCaixaDoBanco } from '../mister/mister-caixa-banco.leitura';
import { EM_COLABORADORES, type Falta } from './agenda-na-tela';
import { exigirAgenda } from './agenda.comum';
import { acabou } from './agenda.regras';
import { faixaDoCaixa, fraseDoDecimo } from './agenda.textos';
import { avisosEmVigor } from './ajustes-da-agenda';
import { BaseDaAgenda, type Base, type Vista } from './base-da-agenda.service';
import { comoSeFazOCaixa, DIAS_DE_EXTRATO, oQueOExtratoDiz, saidasDoCaixa, type Titulo } from './caixa-da-agenda';
import type { LojaDaAgenda } from './cadastro-da-agenda';
import { dataDaObrigacao, diaEscrito } from './datas-das-obrigacoes';
import { anoDoDecimo, caixaDiaADia, fimDoCaixa } from './dinheiro-da-agenda';
import { decimoDaAgenda } from './valores-da-agenda';

/* eslint-disable @typescript-eslint/no-explicit-any */

type AsContas = { abertos: Titulo[]; pagos: Titulo[]; semVencimento: string[] };

/** O total da folha se informa no salário do mês que ainda está em aberto. */
function faltaAFolha(v: Pick<Vista, 'obrigacoes'>, l: LojaDaAgenda): Falta {
  const [salario] = v.obrigacoes.filter((o) => o.tipo === 'salario' && o.lojaId === l.id && !o.fora && !acabou(o.situacao)).sort((a, b) => (a.vence < b.vence ? -1 : 1));
  return {
    oQue: 'folha', texto: `Falta a folha bruta da ${deFora(l.nome, 40)}. Informe o total que o contador mandou${salario ? ` em "${salario.nome}"` : ''}.`, onde: null,
    ...(salario ? { obrigacaoId: salario.id } : {}),
  };
}

/** A conta do 13º, com a agenda já lida: a tela, a conversa, o aviso e a avaliação do Mister dizem o mesmo número. */
export function decimoNaTela(v: Pick<Vista, 'dinheiro' | 'lojas' | 'obrigacoes'> & { ajuste: Pick<Vista['ajuste'], 'comecouEm'> }) {
  const { conta, folhas, semFolha } = decimoDaAgenda(v.lojas, v.dinheiro, v.ajuste.comecouEm);
  const ano = anoDoDecimo(v.dinheiro.hoje);
  const comGente = v.lojas.filter((l) => l.pessoas > 0);
  const [vencimento] = comGente.flatMap((l) => dataDaObrigacao('decimo_1', String(ano), { feriadosDaCidade: l.feriados })?.vence ?? []).sort();
  const deOnde = new Set(folhas.map((f) => f.de)).size > 1 ? folhas.map((f) => `${deFora(f.loja, 40)}, ${f.de}`).join('; ') : (folhas[0]?.de ?? '');
  return {
    hoje: v.dinheiro.hoje,
    ano,
    conta: conta && {
      frase: fraseDoDecimo(conta, vencimento),
      ...conta,
      linhas: [
        { titulo: 'As duas parcelas', centavos: conta.folhaCentavos, detalhe: `${comMaiuscula(deOnde)}. Sem o reajuste da convenção.` },
        { titulo: 'O FGTS do 13º', centavos: conta.fgtsCentavos, detalhe: '8% da folha.' },
        { titulo: 'Total', centavos: conta.totalCentavos, detalhe: null },
        {
          titulo: 'Por mês', centavos: conta.porMesCentavos,
          detalhe: conta.refeita ? 'Refeita com a folha de agosto, descontado o que já devia estar separado.' : conta.de < `${ano}-09` ? 'Em setembro, a conta é refeita com a folha de agosto.' : null,
        },
      ],
    },
    folhas,
    faltam: comGente.length ? semFolha.map((l) => faltaAFolha(v, l)) : [
      { oQue: 'equipe', texto: 'Ninguém está na folha do mês no cadastro. Com a equipe lá, a conta do 13º aparece aqui.', onde: EM_COLABORADORES } satisfies Falta,
    ],
  };
}

/** O caixa dia a dia, com o extrato e as contas já lidos. */
export function caixaNaTela({ hoje, ate, extrato, saidas: s, semVencimento }: {
  hoje: string; ate: string; extrato: ReturnType<typeof oQueOExtratoDiz>; saidas: ReturnType<typeof saidasDoCaixa>; semVencimento: readonly string[];
}) {
  const [desde] = extrato.contas.map((c) => c.saldoEm).sort();
  const faltam = [...extrato.faltam, ...s.faltam];
  const comum = { hoje, ate, faltam, dica: comoSeFazOCaixa(extrato.contas) };
  if (faltam.length || !desde) return { ...comum, conta: null };

  const c = caixaDiaADia({ hoje, ate, contas: extrato.contas, saidas: s.saidas });
  return {
    ...comum,
    conta: {
      faixa: faixaDoCaixa(c, hoje, { temFolha: s.saidas.some((x) => x.folha), semValor: s.semValor.length > 0 }),
      saldo: {
        centavos: extrato.contas.reduce((total, x) => total + x.saldoCentavos, 0),
        texto: `Saldo do extrato importado até ${diaCurto(desde)}`,
        contas: extrato.contas.map((x) => ({ lojaId: x.lojaId, loja: x.loja, centavos: x.saldoCentavos, em: x.saldoEm })),
      },
      dias: c.dias.map((d) => ({
        ...d,
        quando: d.dia === hoje ? `Hoje, ${diaCurto(hoje)}` : diaEscrito(d.dia),
        saem: d.saem.map(({ dia, paga, ...x }) => ({ ...x, detalhe: paga ? `Pago em ${diaCurto(dia)}, depois do dia do extrato` : dia < hoje ? `Venceu em ${diaCurto(dia)}` : null })),
      })),
      menor: c.menor,
      falta: c.falta,
      naoCobre: c.naoCobre,
      semValor: s.semValor.map((i) => ({ obrigacaoId: i.o.id, nome: i.nome, vence: i.o.vence })),
      avisos: [...extrato.avisos, ...s.avisos, ...(semVencimento.length ? [`Sem vencimento em Contas a pagar, e fora da conta: ${nomes(semVencimento)}.`] : [])],
    },
  };
}

/** Quanto guardar para o 13º (AO-10) e o caixa dia a dia (AO-11). Só o presidente vê, e aqui nada se grava. */
@Injectable()
export class CaixaDaAgendaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDaAgenda,
    private readonly financeiro: FinanceiroService,
    private readonly aviso: AvisoAoPresidenteService,
  ) {}

  /**
   * Com uma loja no seletor, a conta é a dela. Falta a folha de uma loja: não há conta, que pela metade enganaria. O `lembrete` é o de todo
   * dia 5, da empresa inteira: ligado nos ajustes, e se ele chega hoje a algum presidente pelo Mister.
   */
  async decimoTerceiro(user: AuthUser, unidade: string | null) {
    exigirAgenda();
    exigirPresidente(user);
    const v = await this.base.vista(user, unidade);
    const ligado = avisosEmVigor(v.ajuste.avisos).decimo === true;
    return { ...decimoNaTela(v), lembrete: { ligado, chega: ligado && (await this.aviso.recebe(user.tenantId, null, 'obrigacao_decimo')), versao: v.ajuste.versao } };
  }

  /** Sempre da empresa inteira, qualquer que seja a loja do seletor: a folha de uma loja sai do mesmo caixa que o DAS. */
  async caixa(user: AuthUser) {
    exigirAgenda();
    exigirPresidente(user);
    return this.caixaDe(user.tenantId, await this.base.ler(user));
  }

  /** O mesmo caixa, com a agenda já lida. */
  async caixaDe(tenantId: string, { hoje, cadastro, obrigacoes }: Pick<Base, 'hoje' | 'cadastro' | 'obrigacoes'>) {
    const ate = fimDoCaixa(hoje);
    const extrato = oQueOExtratoDiz(await lerCaixaDoBanco(this.db, tenantId, somarDias(hoje, -DIAS_DE_EXTRATO), hoje), cadastro.empresas, hoje);
    const [desde] = extrato.contas.map((c) => c.saldoEm).sort();
    const contas = await this.asContas(tenantId, hoje, ate, desde ?? hoje);
    const s = saidasDoCaixa({ hoje, ate, cadastro, obrigacoes, contas: extrato.contas, abertos: contas.abertos, pagos: contas.pagos });
    return caixaNaTela({ hoje, ate, extrato, saidas: s, semVencimento: contas.semVencimento });
  }

  /**
   * As contas a pagar em aberto, as próximas das que se repetem e o que foi pago depois do dia do extrato, tudo do mesmo instante: a conta
   * paga no meio da leitura contaria duas vezes. O que saiu em dinheiro vivo não saiu do banco.
   */
  private asContas(tenantId: string, hoje: string, ate: string, desde: string): Promise<AsContas> {
    const titulo = (l: any, mais: Pick<Titulo, 'dia' | 'centavos' | 'prevista'>): Titulo => ({ id: l.id, lojaId: l.loja ?? null, nome: String(l.nome ?? ''), categoria: l.categoria ?? null, ...mais });
    return this.db.transaction(
      async (tx) => {
        const abertas = linhas(
          await tx.execute(sql`
            select t.id::text as id, t.unidade_id::text as loja, t.descricao as nome, t.categoria, t.vencimento::text as dia, round(${SALDO_DEVIDO} * 100)::bigint as centavos
              from titulo_financeiro t
             where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status = 'aberto' and (t.vencimento is null or t.vencimento <= ${ate}::date) and ${SALDO_DO_TITULO} > 0
             order by t.vencimento, t.id`),
        );
        const proximas = (await this.financeiro.ocorrenciasRecorrentes(tx, tenantId, hoje, ate, null)).filter((o) => o.tipo === 'pagar');
        const series = proximas.length
          ? linhas(
              await tx.execute(sql`
                select t.id::text as id, t.unidade_id::text as loja, t.descricao as nome, t.categoria
                  from titulo_financeiro t where t.tenant_id = ${tenantId}::uuid and t.id = any(${listaPg(proximas.map((o) => o.id))}::uuid[])`),
            )
          : [];
        const pagas = linhas(
          await tx.execute(sql`
            select t.id::text as id, t.unidade_id::text as loja, t.descricao as nome, t.categoria, l.data::text as dia, round(l.valor * 100)::bigint as centavos
              from lancamento_caixa l join titulo_financeiro t on t.id = l.titulo_id and t.tenant_id = l.tenant_id
             where l.tenant_id = ${tenantId}::uuid and l.tipo = 'saida' and l.data > ${desde}::date and l.data <= ${ate}::date and l.forma is distinct from 'dinheiro' and ${FORA_DE_PAR_DE_ESTORNO}
             order by l.data, l.id`),
        );
        return {
          abertos: [
            ...abertas.filter((l) => l.dia).map((l) => titulo(l, { dia: l.dia, centavos: Number(l.centavos), prevista: false })),
            ...proximas.map((o) => titulo(series.find((l) => l.id === o.id) ?? { id: o.id }, { dia: o.data, centavos: o.centavos, prevista: true })),
          ],
          pagos: pagas.map((l) => titulo(l, { dia: l.dia, centavos: Number(l.centavos), prevista: false })),
          semVencimento: abertas.filter((l) => !l.dia).map((l) => `"${deFora(l.nome, 40)}"`),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
}
