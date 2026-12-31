import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { BaseDaAgenda } from '../agenda-obrigacoes/base-da-agenda.service';
import { decimoNaTela } from '../agenda-obrigacoes/caixa-da-agenda.service';
import { anoDoDecimo } from '../agenda-obrigacoes/dinheiro-da-agenda';
import { telefoneParaWhatsapp } from '../compras/pedido-texto';
import { lojasDaEmpresa } from '../compras-prontas/compras-prontas.comum';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { exigirPresidente, telefoneDoCadastro } from '../contas-a-pagar/contas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { governoDisponivel } from '../governo/governo.comum';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { BaseDoCaixaService } from './base-do-caixa.service';
import { exigirCaixa, lerAjuste, lerODito } from './caixa-90-dias.comum';
import { AVISAR_ANTES, DIAS_DO_CAIXA, SO_SE_FALTAR } from './caixa.regras';
import { textosDaOpcao } from './caixa.textos';
import { lerLinhasSemVer, lerNoGoverno, lerPropostas, lerRetiradas, lerSocios } from './dinheiro.leitura';
import { noNomeDaEmpresa, oQueSaiSemVer, pronampeNaTela, propostasNaTela, quantoSaiDoBolso } from './dinheiro.textos';
import { VerCaixaDto } from './dto/caixa-90-dias.dto';
import { oQueResolve, prever } from './e-se';
import { lerJuros, taxasDe } from './juros-do-banco-central';
import { PrevisaoGuardadaService } from './previsao-guardada.service';
import { lerAsEntregas } from './saidas-do-caixa.leitura';
import { reservaDeDezembro } from './socios';
import { reservaNaTela, retiradasDesde, sociosNaTela } from './socios-e-reserva.textos';
import { combinadaNaTela, contaNaTela, provaNaTela, saldoNaTela, type OpcaoNaTela } from './tela-do-caixa';

export interface CompraDeOutroDia {
  nome: string;
  fornecedorId: string | null;
  /** Nulo: a conta é da empresa inteira. */
  lojaId: string | null;
  chave: string;
  para: string;
  texto: string;
}

/** Onde se vê cada coisa que saiu sem ninguém ver. */
const NAS_TAXAS = { rotulo: 'Ver em Taxas do mês', rota: '/formas-pagamento?aba=taxas' };
const NO_EXTRATO = { rotulo: 'Ver no extrato', rota: '/financeiro/banco' };

/**
 * O CAIXA DOS PRÓXIMOS DIAS, PARA LER (CX-1 a CX-9). Tudo aqui é do presidente: o saldo do banco, o empréstimo e a retirada não saem para mais
 * ninguém. Nada se paga, se contrata nem se antecipa. Desligada, a leitura responde só `{ ligada: false }`.
 */
@Injectable()
export class Caixa90DiasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoCaixaService,
    private readonly guardada: PrevisaoGuardadaService,
    private readonly agenda: BaseDaAgenda,
    private readonly relatorios: RelatoriosService,
  ) {}

  /** O caixa, como está ou com o "E se…" que a pessoa escolheu. Sempre da empresa inteira. */
  async ler(user: AuthUser, consulta: unknown) {
    if (!caixa90DiasLigado()) return { ligada: false as const };
    exigirPresidente(user);
    const { se } = lerPelaPorta(VerCaixaDto, consulta);
    const { tenantId } = user;
    await this.abriu(user);
    const { guardado, ...dito } = await lerODito(this.db, tenantId);
    const l = await this.base.ler(tenantId, dito);
    const conta = l.base ? contaNaTela(l.base, taxasDe(await lerJuros(this.db, l.hoje)), se ?? '') : null;
    return {
      ligada: true as const, hoje: l.hoje, ate: l.ate,
      saldo: saldoNaTela(l.saldo, l.hoje), faltam: l.faltam, avisos: l.avisos,
      conta: conta && { ...conta, opcoes: await this.comOTelefone(tenantId, conta.opcoes) },
      combinadas: dito.combinadas.filter((c) => l.valendo.has(c.id)).map(combinadaNaTela),
      ajuste: { dias: guardado.ajuste.dias, minimoCentavos: guardado.ajuste.minimoCentavos },
    };
  }

  /**
   * A compra que esta saída pede para outro dia, com o texto que a tela mostra. Nula: a saída não vale mais, ou não é de uma compra. Quem manda o recado é a
   * peça dos contratos, pelo envio numerado das compras (`contratos-da-loja/contratos-recados.service.ts`): daqui, nada sai.
   */
  async compraDeOutroDia(user: AuthUser, chave: 'compra-1' | 'compra-2'): Promise<CompraDeOutroDia | null> {
    exigirCaixa();
    exigirPresidente(user);
    const { guardado: _guardado, ...dito } = await lerODito(this.db, user.tenantId);
    const { base } = await this.base.ler(user.tenantId, dito);
    const r = base && oQueResolve(base, prever(base), {});
    const o = r?.opcoes.find((x) => x.chave === chave);
    if (!r || !o) return null;
    const [{ alvo, para }] = o.mudancas;
    const { recado } = textosDaOpcao(o, r);
    return recado ? { nome: alvo.nome, fornecedorId: alvo.fornecedorId, lojaId: alvo.lojaId, chave: alvo.chave, para, texto: recado } : null;
  }

  /** A reserva de dezembro e as retiradas dos sócios. À parte: não mudam com o "E se…", e a falha delas não derruba o caixa. */
  async apoio(user: AuthUser) {
    exigirCaixa();
    exigirPresidente(user);
    const { tenantId } = user;
    const hoje = await this.base.hojeDe(tenantId);
    const { ajuste } = await lerAjuste(this.db, tenantId);
    return {
      hoje,
      reserva: await this.reserva(tenantId, hoje),
      socios: ajuste.perguntarRetirada
        ? sociosNaTela({ hoje, eu: user.colaboradorId, retiradas: await lerRetiradas(this.db, tenantId, { de: retiradasDesde(hoje), ate: hoje }), pessoas: await lerSocios(this.db, tenantId) })
        : null,
    };
  }

  /** "Quanto custa o dinheiro": só a conta e a comparação. Quem pede e quem contrata é a pessoa, no banco. */
  async credito(user: AuthUser) {
    exigirCaixa();
    exigirPresidente(user);
    const { tenantId } = user;
    const hoje = await this.base.hojeDe(tenantId);
    const guardado = await lerAjuste(this.db, tenantId);
    const ano = Number(hoje.slice(0, 4)) - 1;
    const vendas = await this.vendasPorMes(tenantId, ano);
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const saem = oQueSaiSemVer(await lerLinhasSemVer(this.db, tenantId, { de: retiradasDesde(hoje), ate: hoje }), { hoje, lojas });
    return {
      hoje,
      bolso: quantoSaiDoBolso(await lerJuros(this.db, hoje)),
      propostas: propostasNaTela(await lerPropostas(this.db, tenantId)),
      // Só com os 12 meses: o limite sai do ano inteiro, e um pedaço dele enganaria.
      pronampe: pronampeNaTela({ ano, faturamentoCentavos: vendas.size === 12 ? [...vendas.values()].reduce((s, v) => s + v, 0) : null }),
      noNome: noNomeDaEmpresa({
        hoje, registratoEm: guardado.registratoEm, protegeEm: guardado.protegeEm, lembrar: guardado.ajuste.lembrarRegistrato, noGoverno: await lerNoGoverno(this.db, tenantId, hoje),
      }),
      semVer: saem.map((s) => ({ titulo: s.titulo, texto: s.texto, onde: s.oQue === 'antecipacao' && conciliacaoDisponivel() ? NAS_TAXAS : NO_EXTRATO })),
    };
  }

  /** A previsão guardada contra o que o extrato mostrou: é o que diz se a conta serve. */
  async previsao(user: AuthUser) {
    exigirCaixa();
    exigirPresidente(user);
    return provaNaTela(await this.guardada.prova(user.tenantId));
  }

  async ajustes(user: AuthUser) {
    exigirCaixa();
    exigirPresidente(user);
    const { ajuste, versao } = await lerAjuste(this.db, user.tenantId);
    return {
      ...ajuste, versao, opcoes: { dias: DIAS_DO_CAIXA, avisarAntes: AVISAR_ANTES, soSeFaltarCentavos: SO_SE_FALTAR },
      /** O lembrete do Registrato sai por Vencimentos › Caixas do governo: aqui, o ajuste não faria nada. */
      registratoNoGoverno: governoDisponivel(),
    };
  }

  // ─── De onde vem ──────────────────────────────────────────────────────────────────────

  /** A primeira vez que o presidente abre o caixa: é ela que liga a previsão guardada e o aviso desta empresa. */
  private async abriu(user: AuthUser): Promise<void> {
    await this.db.execute(sql`
      insert into caixa_dias_ajuste (tenant_id, mudado_por, mudado_por_nome) values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${user.nome ?? null}) on conflict (tenant_id) do nothing`);
  }

  /** O telefone do cadastro, para o recado abrir na conversa certa. Quem manda é a pessoa. */
  private async comOTelefone(tenantId: string, opcoes: readonly OpcaoNaTela[]): Promise<(OpcaoNaTela & { telefone: string | null })[]> {
    const L: (OpcaoNaTela & { telefone: string | null })[] = [];
    for (const o of opcoes) L.push({ ...o, telefone: o.recado && o.mudanca ? telefoneParaWhatsapp(await telefoneDoCadastro(this.db, tenantId, o.mudanca.fornecedorId)) : null });
    return L;
  }

  /** A venda de cada mês daquele ano, em centavos. O mês sem venda não vem. */
  private async vendasPorMes(tenantId: string, ano: number): Promise<Map<string, number>> {
    const porMes = new Map<string, number>();
    for (const l of await this.relatorios.linhasDaVendaOficial(tenantId, `${ano}-01-01`, `${ano}-12-31`)) {
      const mes = String(l.chave).slice(0, 7);
      porMes.set(mes, (porMes.get(mes) ?? 0) + Math.round(Number(l.fat) * 100));
    }
    return new Map([...porMes].filter(([, centavos]) => centavos > 0));
  }

  private async reserva(tenantId: string, hoje: string) {
    const lida = agendaObrigacoesLigada() ? await this.agenda.lerDaEmpresa(tenantId, this.base.agora(), false) : null;
    const decimo = lida && decimoNaTela({ ...lida, lojas: lida.cadastro.lojas });
    const ano = anoDoDecimo(hoje) - 1;
    const lojas = await lojasDaEmpresa(this.db, tenantId);
    const compras = new Map<string, number>();
    for (const e of await lerAsEntregas(this.db, tenantId, lojas, `${ano}-01-01`)) compras.set(e.dia.slice(0, 7), (compras.get(e.dia.slice(0, 7)) ?? 0) + e.centavos);
    const r = reservaDeDezembro({ hoje, decimoCentavos: decimo?.conta?.totalCentavos ?? null, vendas: await this.vendasPorMes(tenantId, ano), compras });
    return reservaNaTela(r, { lojas: lojas.length, semDecimo: !agendaObrigacoesLigada() ? 'Vem da agenda de impostos, que ainda não está ligada' : (decimo?.faltam[0]?.texto ?? 'Abra Impostos e obrigações: é de lá que vem a folha') });
  }
}
