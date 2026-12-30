import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { centavos, ehPresidente, lojasVisiveis, naoAchei, quemFaz, veValores, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { lerSaldoEFolha } from '../mister/mister-indicadores.leitura';
import { fimDoMes } from '../perfil-cliente/calendario-regra';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { TEXTOS_DA_AGENDA } from './agenda.comum';
import { idDaObrigacao } from './agenda.regras';
import { comecar, lerAjuste, lerCadastro, lerLojas, lerRespostas, type Ajuste, type Cadastro, type EmpresaDaAgenda, type LojaDaAgenda, type Respostas } from './cadastro-da-agenda';
import { mesDoDia, mesSeguinte } from './datas-das-obrigacoes';
import { lerGuias, lerLinhas, type GuiaNaAgenda } from './guias-da-agenda';
import { montarObrigacao, prever, quaisExistem, type Gravada, type Janela, type Obrigacao } from './obrigacao-da-agenda';
import { gerenteVe } from './obrigacoes';
import { historico, vendaQueODasPede, type DeOndeVem } from './valores-da-agenda';

// A LEITURA DA AGENDA INTEIRA, uma vez por pedido: as obrigações que a empresa tem, com o que está gravado de cada uma, e o que cada pessoa
// vê delas. A lista, a gaveta, o 13º, o caixa, o mês do contador e toda gravação partem daqui. Sempre FORA de transação: a gravação relê só
// a linha dela, já travada, e a monta de novo pela mesma função.

export type Base = {
  /** O dia de hoje na loja mais antiga, que é o da empresa. */
  hoje: string;
  ajuste: Ajuste;
  cadastro: Cadastro;
  respostas: Respostas;
  /** Todas, com as que o contador disse que a empresa não tem (`fora`). */
  obrigacoes: Obrigacao[];
  dinheiro: DeOndeVem;
};

/** O que esta pessoa vê, com a loja que ela tem no seletor. `empresas`: vazia para o gerente, que não vê o que é da empresa. */
export type Vista = Base & { presidente: boolean; veValores: boolean; lojas: LojaDaAgenda[]; empresas: EmpresaDaAgenda[] };

/**
 * Um ano para trás, nunca antes do dia em que a agenda começou; para a frente, até o fim do mês que vem, e um ano nas de uma vez por ano.
 * `dias`: o caixa de 90 dias precisa das de todo mês até mais longe.
 */
export function janelaDaAgenda(comecouEm: string, hoje: string, dias = 0): Janela {
  const umAnoAntes = `${mesSeguinte(mesDoDia(hoje), -12)}-01`;
  const fim = (n: number): string => fimDoMes(`${mesSeguinte(mesDoDia(hoje), n)}-01`);
  const longe = somarDias(hoje, dias);
  return { de: comecouEm > umAnoAntes ? comecouEm : umAnoAntes, ateDoMes: longe > fim(1) ? longe : fim(1), ateDoAno: fim(12) };
}

@Injectable()
export class BaseDaAgenda {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly regras: VencimentoRegrasService,
    private readonly relatorios: RelatoriosService,
  ) {}

  /** O relógio, num lugar só: a spec põe a data do caso. */
  agora(): Date {
    return new Date();
  }

  /** O que a pessoa vê: o gerente, o salário, o 13º e a taxa da loja dele (AO-15); o presidente com uma loja escolhida, o dela e o da empresa dela. */
  async vista(user: AuthUser, unidade: string | null): Promise<Vista> {
    const lojas = await lojasVisiveis(this.db, user, unidade);
    const base = await this.ler(user);
    const [presidente, valores] = [ehPresidente(user), veValores(user)];
    const ids = new Set(lojas.map((l) => l.id));
    const vistas = base.cadastro.lojas.filter((l) => ids.has(l.id));
    const empresas = presidente ? base.cadastro.empresas.filter((e) => unidade === null || vistas.some((l) => l.empresa === e.lugar)) : [];
    const ve = (o: Obrigacao): boolean => (o.lojaId ? ids.has(o.lojaId) && (presidente || gerenteVe(o.tipo)) : empresas.some((e) => e.lugar === o.empresa));
    return {
      ...base, presidente, veValores: valores, lojas: vistas, empresas,
      obrigacoes: base.obrigacoes.filter(ve).map((o) => (valores ? o : { ...o, valorCentavos: null, estimado: false, valorDe: null, esperado: null })),
    };
  }

  /**
   * Uma obrigação do que a pessoa vê. O presidente abre a de qualquer loja dele, seja qual for a escolhida no alto: é para onde o link do
   * aviso leva. A de outra loja (para o gerente), a de outra empresa e a que não existe respondem igual.
   */
  async achar(user: AuthUser, unidade: string | null, id: string): Promise<{ v: Vista; o: Obrigacao }> {
    const v = await this.vista(user, ehPresidente(user) ? null : unidade);
    const o = v.obrigacoes.find((x) => x.id === id && !x.fora);
    if (!o) throw naoAchei(TEXTOS_DA_AGENDA.naoAchei, 'OBRIGACAO_NAO_ENCONTRADA');
    return { v, o };
  }

  /** O DAS é do presidente: para outra pessoa, a venda não muda nada do que se lê. */
  async ler(user: AuthUser): Promise<Base> {
    const quem = quemFaz(user);
    return this.montar(quem.tenantId, this.agora(), (hoje) => this.ajuste(quem, hoje), ehPresidente(user));
  }

  /**
   * A empresa inteira, sem ninguém pedindo: é dela que saem os avisos. Nula se ninguém abriu a agenda ali, e nada se grava. Sem as vendas, o
   * DAS que não chegou fica sem o valor estimado: só o caixa precisa dele. `dias`: até onde vão as de todo mês, para o caixa de 90 dias.
   */
  async lerDaEmpresa(tenantId: string, agora: Date, comVendas: boolean, dias = 0): Promise<Base | null> {
    const ajuste = await lerAjuste(this.db, tenantId);
    return ajuste && this.montar(tenantId, agora, async () => ajuste, comVendas, dias);
  }

  private async montar(tenantId: string, agora: Date, lerOAjuste: (hoje: string) => Promise<Ajuste>, comVendas: boolean, dias = 0): Promise<Base> {
    const lidas = await lerLojas(this.db, tenantId, agora);
    const hoje = lidas.find((l) => !l.saiu)?.hoje ?? dataNoFuso(agora);
    const ajuste = await lerOAjuste(hoje);
    const janela = janelaDaAgenda(ajuste.comecouEm, hoje, dias);
    // Os feriados vêm dos meses inteiros: o do dia 30 muda a parcela que vence dia 27.
    const cadastro = await lerCadastro(this.db, this.regras, tenantId, lidas, `${mesDoDia(janela.de)}-01`, janela.ateDoAno);
    const respostas = await lerRespostas(this.db, tenantId);
    const gravadas = await this.gravadas(tenantId, Number(janela.de.slice(0, 4)) - 1);
    const porId = new Map(gravadas.map((g) => [idDaObrigacao(g.linha), g]));

    const existem = quaisExistem(cadastro, respostas, janela, gravadas);
    const antes = historico(gravadas);
    const comGente = cadastro.lojas.filter((l) => l.pessoas > 0);
    const dinheiro: DeOndeVem = {
      hoje, ...antes,
      ditaAoMister: comGente.length === 1 ? (await lerSaldoEFolha(this.db, tenantId)).folha : null,
      vendas: comVendas
        ? await this.vendas(tenantId, cadastro, hoje, antes.impostos, existem.flatMap(({ o }) => (o.tipo === 'das' && !estaPaga(porId.get(idDaObrigacao(o))) ? [o] : [])))
        : new Map(),
    };
    return {
      hoje, ajuste, cadastro, respostas, dinheiro,
      obrigacoes: existem.map((x) => {
        const gravada = porId.get(idDaObrigacao(x.o));
        return montarObrigacao(prever(x, respostas, dinheiro, ajuste.diaDaGuia), gravada?.linha ?? null, gravada?.guias ?? []);
      }),
    };
  }

  /** Quem abre a agenda pela primeira vez a começa: o que venceu antes não é cobrado. */
  async ajuste(quem: QuemFaz, hoje: string): Promise<Ajuste> {
    const ja = await lerAjuste(this.db, quem.tenantId);
    if (ja) return ja;
    await comecar(this.db, quem, hoje);
    return (await lerAjuste(this.db, quem.tenantId)) as Ajuste;
  }

  private async gravadas(tenantId: string, desdeOAno: number): Promise<Gravada[]> {
    const linhas = await lerLinhas(this.db, tenantId, { desdeOAno });
    const guias = new Map<string, GuiaNaAgenda[]>(linhas.map((l) => [l.id, []]));
    if (linhas.length) for (const g of await lerGuias(this.db, tenantId, { obrigacoes: linhas.map((l) => l.id) })) guias.get(g.obrigacaoId)?.push(g);
    return linhas.map((linha) => ({ linha, guias: guias.get(linha.id) as GuiaNaAgenda[] }));
  }

  /** A venda de cada dia, por empresa, só dos meses de que o DAS em aberto precisa. A conta é a dos relatórios. */
  private async vendas(
    tenantId: string, { empresas }: Cadastro, hoje: string, impostos: DeOndeVem['impostos'], abertos: readonly { lugar: string; competencia: string }[],
  ): Promise<Map<string, Map<string, number>>> {
    const porEmpresa = new Map<string, Map<string, number>>();
    for (const e of empresas) {
      const meses = vendaQueODasPede(impostos.get(`das.${e.lugar}`), abertos.filter((o) => o.lugar === e.lugar).map((o) => o.competencia), hoje);
      if (!meses) continue;
      const fim = fimDoMes(`${meses.ate}-01`);
      const porDia = new Map<string, number>();
      // Uma empresa só: também o que foi vendido na loja que já fechou.
      for (const loja of empresas.length === 1 ? [null] : e.lojas.map((l) => l.id))
        for (const l of await this.relatorios.linhasDaVendaOficial(tenantId, `${meses.de}-01`, fim < hoje ? fim : hoje, loja))
          porDia.set(l.chave, (porDia.get(l.chave) ?? 0) + centavos(l.fat));
      porEmpresa.set(e.lugar, porDia);
    }
    return porEmpresa;
  }
}

const estaPaga = (g: Gravada | undefined): boolean => !!g && (g.linha.pagaEm !== null || g.guias.some((x) => x.agora === 'paga'));
