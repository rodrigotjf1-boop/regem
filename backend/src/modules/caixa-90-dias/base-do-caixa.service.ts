import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { dataNoFuso, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { BaseDaAgenda, type Base } from '../agenda-obrigacoes/base-da-agenda.service';
import { pareceSer, saidasDoCaixa } from '../agenda-obrigacoes/caixa-da-agenda';
import { lerCadastro, lerLojas, type Cadastro } from '../agenda-obrigacoes/cadastro-da-agenda';
import { lerContasDoCaixa } from '../agenda-obrigacoes/contas-do-caixa.leitura';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { ContasLeituraService } from '../contas-a-pagar/contas-leitura.service';
import { linhas } from '../contas-a-pagar/contas.comum';
import { ContratosNoCaixaService } from '../contratos-da-loja/contratos-no-caixa.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { lerCaixaDoBanco } from '../mister/mister-caixa-banco.leitura';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { avisosDoQueEntra, avisosDoQueSai, avisosDosContratos, avisosSemAgenda, FALA_DO_CAIXA, SEM_FALAR_DA_AGENDA } from './avisos-do-caixa';
import { HORIZONTE, type AjusteDoCaixa } from './caixa.regras';
import type { BaseDoCaixa } from './e-se';
import { oQueEntra, type DiaFraco } from './entradas-do-caixa';
import { lerOQueEntra } from './entradas-do-caixa.leitura';
import { saldoDeHoje, type SaldoDeHoje, type SaldoDigitado } from './saldo-do-caixa';
import { ehDoContrato, oQueSai, saidasDasContas, type ContaParecida, type DataCombinada } from './saidas-do-caixa';
import { lerOQueSai, lerParecidas } from './saidas-do-caixa.leitura';

/** Quanto do extrato se lê: as 4 semanas que não podem ter falha, e uma de folga. */
const DIAS_DE_EXTRATO = 35;

/** `salario.2027-01.<loja>` sem o mês. Dita a primeira folha de uma loja, as seguintes são estimadas por ela: não se pede o mesmo número três vezes. */
const semOMes = (id: string | undefined): string => (id ?? '').replace(/\.[^.]*\./, '.');

const hojeDasLojas = (lojas: readonly { hoje: string; saiu: boolean }[], agora: Date): string => lojas.find((l) => !l.saiu)?.hoje ?? dataNoFuso(agora);

/** Sem isto, a conta não começa. */
export type FaltaNoCaixa = { oQue: 'saldo' | 'folha' | 'venda'; texto: string; obrigacaoId?: string };
/** O que a pessoa disse ao caixa: os ajustes, o saldo digitado e as datas que combinou. */
export type DitoAoCaixa = { ajuste: AjusteDoCaixa; digitado: SaldoDigitado | null; combinadas: readonly DataCombinada[] };
export type LidoDoCaixa = {
  hoje: string;
  ate: string;
  lojas: { id: string; nome: string }[];
  saldo: SaldoDeHoje;
  faltam: FaltaNoCaixa[];
  /** O que ficou fora da conta, e o que vale conferir. */
  avisos: string[];
  /** Nula: falta algo, e meia conta engana. */
  base: BaseDoCaixa | null;
  fracos: DiaFraco[];
  /** As datas combinadas que ainda mudam alguma coisa. */
  valendo: ReadonlySet<string>;
  agenda: Base | null;
  cadastro: Cadastro;
};

/**
 * Tudo o que o caixa dos próximos dias precisa, lido uma vez só: a tela, o "E se…", o aviso e a previsão guardada partem daqui e dizem o mesmo
 * número. Sempre da empresa inteira, qualquer que seja a loja do seletor: a conta do banco é uma só. Aqui nada se grava.
 */
@Injectable()
export class BaseDoCaixaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly agenda: BaseDaAgenda,
    private readonly regras: VencimentoRegrasService,
    private readonly financeiro: FinanceiroService,
    private readonly contas: ContasLeituraService,
    private readonly calendario: CalendarioDaLojaService,
    private readonly contratos: ContratosNoCaixaService,
  ) {}

  /** O relógio, num lugar só: a spec põe a data do caso. */
  agora(): Date {
    return new Date();
  }

  /** O dia da empresa: o da primeira loja que ela usa, no fuso dela. */
  async hojeDe(tenantId: string, agora = this.agora()): Promise<string> {
    return hojeDasLojas(await lerLojas(this.db, tenantId, agora), agora);
  }

  async ler(tenantId: string, dito: DitoAoCaixa, agora = this.agora()): Promise<LidoDoCaixa> {
    const agenda = agendaObrigacoesLigada() ? await this.agenda.lerDaEmpresa(tenantId, agora, true, HORIZONTE) : null;
    const { hoje, cadastro } = agenda ?? (await this.semAAgenda(tenantId, agora));
    const ate = somarDias(hoje, HORIZONTE);
    const lojas = cadastro.lojas.map(({ id, nome }) => ({ id, nome }));

    const saldo = saldoDeHoje({
      hoje, leitura: await lerCaixaDoBanco(this.db, tenantId, somarDias(hoje, -DIAS_DE_EXTRATO), hoje), empresas: cadastro.empresas, digitado: dito.digitado,
      ultimaImportacao: await this.ultimaImportacao(tenantId),
    });
    const desde = saldo.em ?? hoje;
    const porLoja = saldo.saldos.flatMap((s) => (s.lojas ?? lojas.map((l) => l.id)).map((lojaId) => ({ lojaId, saldoEm: s.em })));

    const contas = await lerContasDoCaixa(this.db, this.financeiro, tenantId, { hoje, ate, desde, comDinheiro: true });
    const s = saidasDoCaixa({
      hoje, ate, cadastro, obrigacoes: agenda?.obrigacoes ?? [], contas: porLoja, abertos: contas.abertos, pagos: contas.pagos, fala: agenda ? FALA_DO_CAIXA : SEM_FALAR_DA_AGENDA,
    });
    const entra = await lerOQueEntra(this.db, this.calendario, tenantId, { hoje, ate, desde, lojas });
    const { fora, ...sai } = await lerOQueSai(this.db, this.contas, tenantId, { hoje, ate, agora });
    const dosContratos = await this.contratos.ler(tenantId, { hoje, ate, agora });
    // As lançadas e as que se repetem em Contas a pagar. Sem contrato nenhum, não há por que as ler de novo.
    const parecidas: ContaParecida[] = dosContratos.contratos.length || dosContratos.incompletos.length
      ? [
          ...(await lerParecidas(this.db, tenantId, { hoje, ate })),
          ...contas.abertos.filter((t) => t.prevista).map((t) => ({ lojaId: t.lojaId, fornecedorId: t.fornecedorId ?? null, textos: [t.categoria, t.nome], dia: t.dia, centavos: t.centavos })),
        ]
      : [];
    const { saidas, valendo } = oQueSai({
      ...sai, contratos: dosContratos.contratos, parecidas, hoje, ate, contas: saidasDasContas(s.saidas, s.daConta), comCostume: dito.ajuste.costume, combinadas: dito.combinadas,
      // Com a agenda, o imposto e a folha são dela, mesmo que alguém os tenha posto entre as contas de todo mês.
      todoMes: agenda ? sai.todoMes.filter((c) => !pareceSer({ nome: c.nome, categoria: null }).length) : sai.todoMes,
      saldoEm: (lojaId) => porLoja.find((c) => c.lojaId === lojaId)?.saldoEm ?? desde,
    });

    const parece = (tipo: 'salario' | 'das'): boolean => contas.abertos.some((t) => pareceSer(t).includes(tipo));
    const faltam: FaltaNoCaixa[] = [
      ...saldo.faltam.map((texto) => ({ oQue: 'saldo' as const, texto })),
      ...s.faltam.filter((f, i, L) => L.findIndex((x) => semOMes(x.obrigacaoId) === semOMes(f.obrigacaoId)) === i)
        .map((f) => ({ oQue: 'folha' as const, texto: f.texto, ...(f.obrigacaoId ? { obrigacaoId: f.obrigacaoId } : {}) })),
      ...(entra.semHistorico ? [{ oQue: 'venda' as const, texto: 'Ainda não há 4 semanas de venda no Regem: sem elas, não dá para dizer o que entra.' }] : []),
    ];
    return {
      hoje, ate, lojas, saldo, faltam, fracos: entra.fracos, valendo, agenda, cadastro,
      avisos: [
        ...saldo.avisos,
        ...s.avisos,
        ...(agenda ? [] : avisosSemAgenda({
          folha: !parece('salario') && cadastro.lojas.some((l) => l.pessoas > 0), imposto: !parece('das') && cadastro.empresas.some((e) => e.regime.cobre), temAAba: agendaObrigacoesLigada(),
        })),
        ...avisosDoQueEntra(entra, { comTaxas: conciliacaoDisponivel() }),
        ...avisosDoQueSai({ ...fora, semVencimento: contas.semVencimento }),
        ...avisosDosContratos(dosContratos.incompletos.filter((c) => !parecidas.some((x) => ehDoContrato(c, x))).map((c) => c.nome)),
      ],
      base: faltam.length || !saldo.saldos.length ? null : {
        hoje, ate, saldos: saldo.saldos, saidas, minimoCentavos: dito.ajuste.minimoCentavos, entra: oQueEntra({ hoje, ate, desde, formas: entra.formas, repasses: entra.repasses, peso: entra.peso }),
      },
    };
  }

  /** As lojas, a gente e o regime, para a empresa que não usa a agenda de impostos. */
  private async semAAgenda(tenantId: string, agora: Date): Promise<{ hoje: string; cadastro: Cadastro }> {
    const lidas = await lerLojas(this.db, tenantId, agora);
    const hoje = hojeDasLojas(lidas, agora);
    return { hoje, cadastro: await lerCadastro(this.db, this.regras, tenantId, lidas, `${hoje.slice(0, 7)}-01`, somarDias(hoje, HORIZONTE)) };
  }

  private async ultimaImportacao(tenantId: string): Promise<Date | null> {
    const [l] = linhas(await this.db.execute(sql`select max(criado_em) as em from banco_importacao where tenant_id = ${tenantId}::uuid`));
    return l?.em ? new Date(l.em) : null;
  }
}
