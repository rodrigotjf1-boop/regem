import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { situacaoDoTipo } from '../banco-repasses/banco-repasses.regras';
import type { Fonte } from '../banco-repasses/mascara';
import { ConciliacaoPinService, type UsoDoPin } from './conciliacao-pin.service';
import { conflito, exigirDisponivel, exigirPresidente, naoAchei, noRetrato, quemFaz, recusa } from './conciliacao.comum';
import { calcularMes, golpesMarcados, lerLancamento, lerResumoVaiPara, linhasDe, pedidoDoPix, type Executor, type MesCalculado } from './conciliacao.fontes';
import { abrirMes, acoesDe, aoCasar, creditosUsados, mesPedido, nomeDoMes, oQueFaltaParaFechar, podeCasar, porQueNaoServe, semOCredito, versaoDoMes } from './conciliacao.mes';
import {
  cienteDoPrazo,
  contaDoMes,
  contestarAte,
  extratoAte,
  mesDe,
  mesEmQueAparece,
  oQueAceitar,
  oQueReconhecer,
  primeiroDiaDoMes,
  type AjusteDePe,
  type Linha,
  type TipoDaMarca,
  type TipoDoAjuste,
} from './conciliacao.regras';
import { lerPropostaAutorizada, type AceiteDaProposta, type FechamentoDaProposta } from './conciliacao.proposta';
import { aceitosEm } from './conciliacao.retrato';
import { taxasDoMes } from './conciliacao.taxas';
import { dm, mesEscrito, perguntaPronta, quantos } from './conciliacao.textos';
import type { AceitarDto, AnotarDto, CasarDto, DesfazerDto, DesmarcarGolpeDto, FecharMesDto, MarcarGolpeDto, ReabrirMesDto, ReconhecerDto } from './dto/conciliacao.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que a tela mostra depois de decidir. A linha pode ter mudado de mês: quem casa um crédito de outro mês a leva para lá. */
export interface Feito {
  mes: string;
  chave: string | null;
  feito: string;
}

/** O PIN que a tela mandou. Nulo: a página do PIN do Mister já o conferiu, e a proposta gravada é a prova. */
type PinDaTela = { em: UsoDoPin; valor: string } | null;

type SituacaoDaMae = 'aberto' | 'fechado';
/** Os meses que a decisão mexe: a mãe de cada um é travada antes de conferir de novo. */
interface Plano {
  meses: string[];
}

const mudou = () => conflito('Este recebível mudou desde que você abriu. Confira de novo antes de decidir.', 'MUDOU');
const mesFechado = (mes: string) => conflito(`${nomeDoMes(mes)} está fechado. Para mudar, reabra o mês.`, 'MES_FECHADO');
const jaFechado = (mes: string) => conflito(`${nomeDoMes(mes)} já está fechado. Atualize a tela.`, 'MES_JA_FECHADO');
const jaDesfeito = (o: string) => conflito(`${o} já foi desfeito. Atualize a tela.`, 'JA_DESFEITO');
const soAberto = (situacao: SituacaoDaMae, mes: string) => {
  if (situacao === 'fechado') throw mesFechado(mes);
};
const qualquer = () => undefined;
const meses = (xs: readonly string[]): string[] => [...new Set(xs)].sort();

/** O ajuste que sai quando o casamento é desfeito: a diferença aceita era contra aquele crédito. */
const SAI_AO_DESFAZER: readonly TipoDoAjuste[] = ['diferenca'];
const MOTIVO_DO_RECONHECO = 'Reconheço o contrato';
/** O crédito servia, e alguém o usou ou o tirou da conta depois. */
const JA_NAO_SERVE = ['CREDITO_JA_USADO', 'CREDITO_NAO_E_DA_LOJA'];

/**
 * AS DECISÕES DA PESSOA (CN-6, CN-7 e CN-10 a CN-12). Nenhuma paga, transfere, antecipa nem abre contestação: todas só gravam o que ela
 * decidiu sobre o que já aconteceu no banco. Só o presidente, e o PIN de aprovação em tudo o que mexe na conta.
 *
 * Todas seguem a mesma ordem: conferir tudo num retrato, sem gravar e sem gastar o PIN; conferir o PIN; e então, com a mãe do mês travada
 * (V111), conferir DE NOVO e gravar na mesma transação. O mês fechado recusa qualquer mudança. Duas decisões juntas sobre o mesmo mês
 * entram uma depois da outra, e a segunda vê o que a primeira gravou.
 *
 * Pelo Mister só se aceita uma diferença e se fecha o mês (`…PelaProposta`): o miolo é o mesmo, e o que muda é de onde vem o pedido.
 */
@Injectable()
export class ConciliacaoDecisoesService {
  private readonly logger = new Logger(ConciliacaoDecisoesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pins: ConciliacaoPinService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── aceitar e reconhecer ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Aceitar a diferença que a pessoa viu, com o motivo: vira um "Ajuste de conciliação" (CN-6). */
  async aceitar(user: AuthUser, c: AceitarDto): Promise<Feito> {
    this.exigir(user);
    return this.gravarOAceite(user, c, { em: 'aceitar', valor: c.pin });
  }

  async aceitarPelaProposta(user: AuthUser, propostaId: string): Promise<Feito> {
    this.exigir(user);
    return this.gravarOAceite(user, await lerPropostaAutorizada(this.db, user, propostaId, 'aceitar_diferenca'), null);
  }

  private async gravarOAceite(user: AuthUser, c: AceiteDaProposta, pin: PinDaTela): Promise<Feito> {
    const hoje = hojeISO();
    const p = await this.decidir(user, {
      pin,
      conferir: async (ex) => {
        const { mes, l } = await this.linhaAberta(ex, user, hoje, c);
        const a = oQueAceitar(l);
        if (!a?.centavos) throw conflito('Não há o que aceitar neste recebível.', 'NADA_A_ACEITAR');
        return { meses: [mes], mes, l, a };
      },
      gravar: (tx, { mes, l, a }) => this.lancarAjuste(tx, user, mes, l, a.tipo, a.centavos, c.motivo),
    });
    await this.auditar(user, 'conciliacao_aceitar', p.l, { mes: p.mes, ajuste: p.a.tipo, centavos: p.a.centavos, motivo: c.motivo });
    return { mes: p.mes, chave: c.chave, feito: 'Aceito com o PIN. O ajuste foi lançado e fica no histórico.' };
  }

  /** "Reconheço" o contrato do repasse retido (CN-11): deixa de pedir a pessoa. Nada é pago. */
  async reconhecer(user: AuthUser, c: ReconhecerDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    const p = await this.decidir(user, {
      pin: { em: 'reconhecer', valor: c.pin },
      conferir: async (ex) => {
        const { mes, l } = await this.linhaAberta(ex, user, hoje, c);
        const a = oQueReconhecer(l);
        if (!a) throw conflito('Este recebível não tem repasse retido a reconhecer.', 'NADA_A_RECONHECER');
        return { meses: [mes], mes, l, a };
      },
      gravar: async (tx, { mes, l, a }) => {
        await this.lancarAjuste(tx, user, mes, l, a.tipo, a.centavos, MOTIVO_DO_RECONHECO);
        await this.tirarMarcas(tx, user, c.chave, ['nao_reconheco']);
      },
    });
    await this.auditar(user, 'conciliacao_reconhecer', p.l, { mes: p.mes, centavos: p.a.centavos });
    return { mes: p.mes, chave: c.chave, feito: 'Reconhecido com o PIN.' };
  }

  // ── casar à mão e desfazer ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Casar à mão um crédito do extrato com este recebível (CN-7). O valor diferente pede o motivo, e a diferença vira um ajuste. A linha
   * passa ao mês em que o dinheiro caiu, e os dois meses têm de estar abertos.
   */
  async casar(user: AuthUser, c: CasarDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    const p = await this.decidir(user, {
      pin: { em: 'casar', valor: c.pin },
      conferir: async (ex, travado) => {
        const { mes, calc, l } = await this.linhaAberta(ex, user, hoje, c);
        if (!podeCasar(l)) throw conflito('Este recebível não se casa à mão.', 'NAO_CASA');
        const credito = await lerLancamento(ex, user.tenantId, c.lancamentoId, travado);
        if (!credito) throw naoAchei('Este crédito não está mais no extrato. Atualize a tela.', 'LANCAMENTO_NAO_ENCONTRADO');

        const mesDoCredito = mesDe(credito.dia);
        const la = mesDoCredito === mes ? calc : await calcularMes(ex, user.tenantId, mesDoCredito, hoje);
        if (la.fechados.has(mesDoCredito)) throw mesFechado(mesDoCredito);
        const naoServe = porQueNaoServe(credito, l, new Set([...creditosUsados(calc), ...creditosUsados(la)]));
        if (naoServe) throw (JA_NAO_SERVE.includes(naoServe.codigo) ? conflito : recusa)(naoServe.texto, naoServe.codigo);

        const casado = aoCasar(calc, c.chave, credito);
        if (!casado) throw conflito('Este recebível não se casa à mão.', 'NAO_CASA');
        const { sai, sobra } = casado;
        if (sobra && !c.motivo) throw recusa('O valor do crédito é diferente do esperado. Conte o motivo.', 'MOTIVO_OBRIGATORIO', { diferencaCentavos: sobra });
        return { meses: [mes, mesDoCredito], mes, mesDoCredito, l, credito, sai, sobra };
      },
      gravar: async (tx, { mes, mesDoCredito, l, credito, sai, sobra }) => {
        for (const a of sai) await this.estornar(tx, user, mes, l, a, `Casado com o crédito de ${dm(credito.dia)}`);
        const { id, nome } = quemFaz(user);
        await tx.execute(sql`
          insert into conciliacao_casamento (tenant_id, unidade_id, chave, origem, lancamento_id, valor_centavos, motivo, criado_por, criado_por_nome)
          values (${user.tenantId}::uuid, ${l.recebivel.unidadeId}::uuid, ${c.chave}, 'mao', ${credito.id}::uuid, ${credito.centavos}, ${c.motivo ?? null}, ${id}::uuid, ${nome})`);
        await tx.execute(sql`update banco_lancamento set situacao = 'casado' where id = ${credito.id}::uuid and tenant_id = ${user.tenantId}`);
        // O repasse da 99 é o mesmo em Banco e repasses: casado aqui, fica casado lá.
        if (c.chave.startsWith('99:'))
          await tx.execute(sql`
            update repasse_99_semana set lancamento_id = ${credito.id}::uuid, casado_em = clock_timestamp(), atualizado_em = clock_timestamp()
             where id = ${c.chave.slice(3)}::uuid and tenant_id = ${user.tenantId}`);
        if (sobra) await this.lancarAjuste(tx, user, mesDoCredito, l, 'diferenca', sobra, c.motivo!);
      },
    });
    await this.auditar(user, 'conciliacao_casar', p.l, { mes: p.mesDoCredito, lancamento: p.credito.id, centavos: p.credito.centavos, sobraCentavos: p.sobra, motivo: c.motivo ?? null });
    return { mes: p.mesDoCredito, chave: c.chave, feito: p.sobra ? 'Casado com o PIN. A diferença virou um ajuste, com o seu motivo.' : 'Casado com o PIN.' };
  }

  /** Desfazer um ajuste (vira um estorno) ou um casamento feito à mão: o histórico guarda os dois. */
  async desfazer(user: AuthUser, c: DesfazerDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    const p = await this.decidir(user, {
      pin: { em: 'desfazer', valor: c.pin },
      conferir: async (ex) => {
        const { mes, calc, l } = await this.linhaAberta(ex, user, hoje, c);
        const dePe = calc.dados.ajustes.get(c.chave) ?? [];
        if (c.tipo === 'ajuste') {
          const a = dePe.find((x) => x.id === c.id);
          if (!a) throw jaDesfeito('Este ajuste');
          return { meses: [mes], mes, volta: mes, l, sai: [a], lancamentoId: null };
        }
        const k = linhasDe(
          await ex.execute(sql`
            select lancamento_id::text as lancamento_id from conciliacao_casamento
             where id = ${c.id}::uuid and tenant_id = ${user.tenantId} and chave = ${c.chave} and origem = 'mao' and desfeito_em is null`),
        )[0];
        if (!k) throw jaDesfeito('Este casamento');
        const sai = dePe.filter((a) => SAI_AO_DESFAZER.includes(a.tipo));
        // Sem o crédito, a linha volta ao mês em que se esperava o dinheiro: se ele já fechou, não há onde ela apareça.
        const sem = semOCredito(calc.dados, c.chave, k.lancamento_id, sai.map((a) => a.id));
        const volta = (sem && mesEmQueAparece(sem, calc.fechados)) ?? mes;
        if (calc.fechados.has(volta))
          throw conflito(`Sem este crédito, o recebível volta para ${mesEscrito(volta)}, que está fechado. Reabra ${mesEscrito(volta)} antes.`, 'MES_FECHADO');
        return { meses: [mes, volta], mes, volta, l, sai, lancamentoId: k.lancamento_id as string };
      },
      gravar: async (tx, { mes, l, sai, lancamentoId }) => {
        for (const a of sai) await this.estornar(tx, user, mes, l, a, c.motivo);
        if (!lancamentoId) return;
        await this.desfazerCasamentos(tx, user, sql`id = ${c.id}::uuid`, c.motivo);
      },
    });
    await this.auditar(user, 'conciliacao_desfazer', p.l, { mes: p.mes, desfez: c.tipo, id: c.id, motivo: c.motivo });
    return { mes: p.volta, chave: c.chave, feito: c.tipo === 'ajuste' ? 'Desfeito com o PIN. O estorno foi lançado.' : 'Desfeito com o PIN. O crédito voltou para o extrato.' };
  }

  // ── fechar e reabrir ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Fechar o mês da empresa inteira (CN-12): só com o extrato do mês todo e nada pedindo a pessoa. Guarda a cópia de cada linha, os totais
   * e as taxas: dali em diante o mês se lê da cópia, e o extrato importado depois não muda nada.
   */
  async fechar(user: AuthUser, pedido: string, c: FecharMesDto): Promise<Feito> {
    this.exigir(user);
    return this.gravarOFechamento(user, { mes: mesPedido(pedido, hojeISO()), versao: c.versao }, { em: 'fechar', valor: c.pin });
  }

  async fecharPelaProposta(user: AuthUser, propostaId: string): Promise<Feito> {
    this.exigir(user);
    return this.gravarOFechamento(user, await lerPropostaAutorizada(this.db, user, propostaId, 'fechar_conciliacao'), null);
  }

  private async gravarOFechamento(user: AuthUser, c: FechamentoDaProposta, pin: PinDaTela): Promise<Feito> {
    const hoje = hojeISO();
    const { mes } = c;
    const p = await this.decidir(user, {
      pin,
      mae: (situacao, m) => {
        if (situacao === 'fechado') throw jaFechado(m);
      },
      conferir: async (ex) => {
        const calc = await calcularMes(ex, user.tenantId, mes, hoje);
        if (calc.fechados.has(mes)) throw jaFechado(mes);
        const motivos = oQueFaltaParaFechar(mes, hoje, calc.linhas, calc.dados.lojas, calc.trechos);
        if (motivos.length) throw conflito(motivos.map((m) => m.texto).join(' '), 'AINDA_NAO_FECHA', { motivos });
        if (versaoDoMes(calc.linhas) !== c.versao) throw conflito('O mês mudou desde que você abriu. Confira de novo antes de fechar.', 'MUDOU');
        return { meses: [mes], calc, conta: contaDoMes(calc.linhas), resumoPara: await lerResumoVaiPara(ex, user.tenantId) };
      },
      gravar: (tx, { calc, resumoPara }) => this.guardarOMes(tx, user, mes, calc, hoje, resumoPara),
    });
    await this.auditar(user, 'conciliacao_fechar', null, { mes, recebiveis: p.conta.recebiveis, deviaCentavos: p.conta.deviaCentavos, caiuCentavos: p.conta.caiuCentavos });
    const resumo = p.resumoPara ? ` O resumo vai para ${p.resumoPara}.` : '';
    return { mes, chave: null, feito: `${nomeDoMes(mes)} fechado com o PIN. ${quantos(p.conta.recebiveis, 'recebível guardado', 'recebíveis guardados')}.${resumo}` };
  }

  /** Reabrir, com o motivo: os ajustes aceitos continuam, e a vez que o mês fechou fica no histórico. */
  async reabrir(user: AuthUser, pedido: string, c: ReabrirMesDto): Promise<Feito> {
    this.exigir(user);
    const mes = mesPedido(pedido, hojeISO());
    const dia = primeiroDiaDoMes(mes);
    await this.decidir(user, {
      pin: { em: 'reabrir', valor: c.pin },
      mae: qualquer,
      conferir: async (ex) => {
        if (!(await this.estaFechado(ex, user.tenantId, mes))) throw conflito(`${nomeDoMes(mes)} já está em aberto. Atualize a tela.`, 'MES_JA_ABERTO');
        return { meses: [mes] };
      },
      gravar: async (tx) => {
        const { id, nome } = quemFaz(user);
        await tx.execute(sql`
          update conciliacao_fechamento
             set reaberto_por = ${id}::uuid, reaberto_por_nome = ${nome}, reaberto_em = clock_timestamp(), reaberto_motivo = ${c.motivo}
           where tenant_id = ${user.tenantId} and mes = ${dia}::date and reaberto_em is null`);
        await tx.execute(sql`update conciliacao_mes set situacao = 'aberto', atualizado_em = clock_timestamp() where tenant_id = ${user.tenantId} and mes = ${dia}::date`);
      },
    });
    await this.auditar(user, 'conciliacao_reabrir', null, { mes, motivo: c.motivo });
    return { mes, chave: null, feito: `${nomeDoMes(mes)} reaberto com o PIN.` };
  }

  // ── as anotações (sem PIN: não mexem na conta) ────────────────────────────────────────────────────────────────────────────────

  /** "Perguntei", "contestei", "não reconheço", "ciente do prazo" — e tirar a anotação. Repetir não faz nada. */
  async anotar(user: AuthUser, c: AnotarDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    const mes = mesPedido(c.mes, hoje);
    const p = await this.decidir(user, {
      mae: qualquer,
      conferir: async (ex) => {
        const m = await abrirMes(ex, user.tenantId, mes, hoje);
        const l = m.linhas.find((x) => x.recebivel.chave === c.chave);
        if (!l) throw mudou();
        // Perguntar e contestar continuam depois de fechado: não mudam o que o mês guardou.
        if (m.fechamento && c.tipo !== 'perguntei' && c.tipo !== 'contestei') throw mesFechado(mes);
        const anotada = l.recebivel.marcas.some((x) => x.tipo === c.tipo);
        const nada = c.tirar ? !anotada : c.tipo === 'ciente_prazo' ? cienteDoPrazo(l.recebivel) : anotada;
        if (!nada && !c.tirar) {
          const a = acoesDe(l, { mesAberto: !m.fechamento, temPergunta: !!perguntaPronta(l, { empresa: '', loja: l.recebivel.loja, cnpj: null }) });
          const cabe = { perguntei: a.perguntei, contestei: a.contestei, nao_reconheco: a.naoReconheco, ciente_prazo: a.cienteDoPrazo }[c.tipo];
          if (!cabe) throw conflito('Esta anotação não cabe neste recebível agora. Atualize a tela.', 'NAO_CABE');
        }
        return { meses: [mes], l, nada };
      },
      gravar: async (tx, { l, nada }) => {
        if (nada) return;
        await this.tirarMarcas(tx, user, c.chave, [c.tipo]);
        if (!c.tirar) await this.marcar(tx, user, l.recebivel.unidadeId, c.chave, c.tipo, c.tipo === 'ciente_prazo' ? { dias: l.recebivel.prazo!.real } : {});
      },
    });
    if (!p.nada) await this.auditar(user, 'conciliacao_anotar', p.l, { mes, anotou: c.tipo, tirou: !!c.tirar });
    return { mes, chave: c.chave, feito: c.tirar ? 'Anotação tirada.' : 'Anotado.' };
  }

  /**
   * A pessoa marca que um Pix do cardápio foi devolvido por suspeita de golpe (CN-10), com a saída do extrato ou só com o dia. O provedor
   * ainda não diz isso ao Regem. A venda continua na conta do mês dela; o que saiu vira uma linha, com o prazo para contestar.
   */
  async marcarGolpe(user: AuthUser, c: MarcarGolpeDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    if ((c.devolvidoEm === undefined) === (c.lancamentoId === undefined)) throw recusa('Escolha a linha do extrato em que o Pix saiu ou diga o dia, um dos dois.', 'DIA_OU_SAIDA');
    if (c.devolvidoEm !== undefined && !ehDia(c.devolvidoEm)) throw recusa('devolvidoEm: este dia não existe.', 'DIA_INVALIDO');
    const chave = `golpe:${c.pedidoId.toLowerCase()}`;
    const p = await this.decidir(user, {
      conferir: async (ex, travado) => {
        const pix = await pedidoDoPix(ex, user.tenantId, c.pedidoId);
        if (!pix) throw naoAchei('Não achei este pedido pago no Pix do cardápio.', 'PIX_NAO_ENCONTRADO');
        if ((await golpesMarcados(ex, user.tenantId, [pix.id])).size) throw conflito('Este Pix já está marcado como devolvido por golpe.', 'JA_MARCADO');
        const saida = c.lancamentoId ? await lerLancamento(ex, user.tenantId, c.lancamentoId, travado) : null;
        if (c.lancamentoId) {
          if (!saida) throw naoAchei('Esta linha não está mais no extrato. Atualize a tela.', 'LANCAMENTO_NAO_ENCONTRADO');
          if (saida.centavos >= 0) throw recusa('Escolha a linha do extrato em que o Pix saiu da conta.', 'SO_SAIDA');
          if (pix.unidadeId && saida.unidadeId !== pix.unidadeId) throw recusa('Esta saída é da conta de outra loja.', 'OUTRA_LOJA');
          if (saida.situacao === 'casado') throw conflito('Esta linha do extrato já é de outro recebível.', 'LANCAMENTO_JA_USADO');
          if (saida.situacao === 'nao_e_da_loja') throw conflito('Esta linha está marcada como "não é da loja". Mude antes, em Banco e repasses.', 'LANCAMENTO_NAO_E_DA_LOJA');
          if (-saida.centavos > pix.centavos) throw recusa('Esta saída é maior do que o pedido.', 'VALOR_MAIOR');
        }
        const dia = saida?.dia ?? c.devolvidoEm!;
        if (dia < pix.pagoEm || dia > hoje) throw recusa(`O dia da devolução fica entre ${dm(pix.pagoEm)}, quando o pedido foi pago, e hoje.`, 'DIA_FORA');
        const mes = mesDe(dia);
        if (await this.estaFechado(ex, user.tenantId, mes)) throw mesFechado(mes);
        return { meses: [mes], mes, dia, pix, saida, centavos: saida ? -saida.centavos : pix.centavos };
      },
      gravar: async (tx, { dia, pix, saida, centavos }) => {
        const { id, nome } = quemFaz(user);
        await this.marcar(tx, user, pix.unidadeId, chave, 'golpe', { pedidoId: pix.id, pedido: pix.pedido, centavos, devolvidoEm: dia, unidadeId: pix.unidadeId, pagoEm: pix.pagoEm, entregueEm: pix.entregueEm });
        if (!saida) return;
        await tx.execute(sql`
          insert into conciliacao_casamento (tenant_id, unidade_id, chave, origem, lancamento_id, valor_centavos, criado_por, criado_por_nome)
          values (${user.tenantId}::uuid, ${pix.unidadeId}::uuid, ${chave}, 'golpe', ${saida.id}::uuid, ${saida.centavos}, ${id}::uuid, ${nome})`);
        await tx.execute(sql`update banco_lancamento set situacao = 'casado' where id = ${saida.id}::uuid and tenant_id = ${user.tenantId}`);
      },
    });
    await this.auditar(user, 'conciliacao_golpe', null, { mes: p.mes, chave, centavos: p.centavos, dia: p.dia, comExtrato: !!p.saida }, p.pix.unidadeId);
    const ate = contestarAte(p.dia);
    return { mes: p.mes, chave, feito: ate < hoje ? 'Marcado. O prazo de 80 dias para contestar já passou.' : `Marcado. Dá para contestar até ${dm(ate)}.` };
  }

  /** Desmarcar o golpe: a linha some, e a saída volta para o extrato. O que foi aceito ou casado nela se desfaz antes. */
  async desmarcarGolpe(user: AuthUser, c: DesmarcarGolpeDto): Promise<Feito> {
    this.exigir(user);
    const hoje = hojeISO();
    const p = await this.decidir(user, {
      conferir: async (ex) => {
        const { mes, calc, l } = await this.linhaAberta(ex, user, hoje, c);
        if (calc.dados.ajustes.get(c.chave)?.length) throw conflito('Desfaça antes o ajuste desta perda.', 'DESFACA_O_AJUSTE');
        if (l.recebivel.caiu.some((x) => x.como === 'mao')) throw conflito('Desfaça antes o casamento com o crédito que voltou.', 'DESFACA_O_CASAMENTO');
        return { meses: [mes], mes, l };
      },
      gravar: async (tx) => {
        await this.tirarMarcas(tx, user, c.chave);
        await this.desfazerCasamentos(tx, user, sql`chave = ${c.chave} and origem = 'golpe'`, null);
      },
    });
    await this.auditar(user, 'conciliacao_golpe_desfazer', p.l, { mes: p.mes });
    return { mes: p.mes, chave: null, feito: 'Desmarcado.' };
  }

  // ── o caminho de toda decisão ─────────────────────────────────────────────────────────────────────────────────────────────────

  private exigir(user: AuthUser): void {
    exigirDisponivel();
    exigirPresidente(user);
  }

  private async decidir<P extends Plano>(
    user: AuthUser,
    x: {
      pin?: PinDaTela;
      /** Tudo o que impede. Roda duas vezes: no retrato, antes do PIN, e com a mãe travada, antes de gravar. */
      conferir: (ex: Executor, travado: boolean) => Promise<P>;
      gravar: (tx: Executor, p: P) => Promise<void>;
      /** O que a situação do mês permite; sem dizer, só o mês aberto. */
      mae?: (situacao: SituacaoDaMae, mes: string) => void;
    },
  ): Promise<P> {
    const antes = await noRetrato(this.db, (ex) => x.conferir(ex, false));
    if (x.pin) await this.pins.conferir(user, x.pin.em, x.pin.valor);
    const travar = meses(antes.meses);
    return this.comAMaeTravada(user.tenantId, travar, x.mae ?? soAberto, async (tx) => {
      const p = await x.conferir(tx, true);
      if (meses(p.meses).join() !== travar.join()) throw mudou();
      await x.gravar(tx, p);
      return p;
    });
  }

  /**
   * A transação de uma decisão. O primeiro comando trava a mãe de cada mês, na ordem deles: a decisão que chegou junto espera e, quando a
   * outra termina, o Postgres a recusa (40001) e ela recomeça com um retrato novo, já com o que a outra gravou.
   */
  private async comAMaeTravada<R>(tenantId: string, travar: readonly string[], mae: (situacao: SituacaoDaMae, mes: string) => void, fazer: (tx: Executor) => Promise<R>): Promise<R> {
    const linhas = travar.map((m) => sql`(${tenantId}::uuid, ${primeiroDiaDoMes(m)}::date)`);
    await this.db.execute(sql`insert into conciliacao_mes (tenant_id, mes) values ${sql.join(linhas, sql`, `)} on conflict do nothing`);
    try {
      return await repetirNoImpasse(
        () =>
          this.db.transaction(
            async (tx) => {
              for (const m of travar) {
                const r = await tx.execute(sql`
                  update conciliacao_mes set atualizado_em = clock_timestamp()
                   where tenant_id = ${tenantId} and mes = ${primeiroDiaDoMes(m)}::date returning situacao`);
                mae(linhasDe(r)[0].situacao, m);
              }
              return fazer(tx);
            },
            { isolationLevel: 'repeatable read' },
          ),
        { tentativas: 6, aoRepetir: (n, e: any) => this.logger.warn(`decisão repetida (${n}ª vez) por outra ao mesmo tempo: ${e?.code ?? e?.message}`) },
      );
    } catch (e: any) {
      // O índice único é a última barreira: o mesmo crédito em dois recebíveis, o mesmo ajuste duas vezes.
      if (e?.code === '23505') throw mudou();
      throw e;
    }
  }

  /** A linha no mês aberto, igual à que a pessoa viu (V141). */
  private async linhaAberta(ex: Executor, user: AuthUser, hoje: string, c: { mes: string; chave: string; versao?: string }): Promise<{ mes: string; calc: MesCalculado; l: Linha }> {
    const mes = mesPedido(c.mes, hoje);
    const calc = await calcularMes(ex, user.tenantId, mes, hoje);
    if (calc.fechados.has(mes)) throw mesFechado(mes);
    const l = calc.linhas.find((x) => x.recebivel.chave === c.chave);
    if (!l || (c.versao !== undefined && l.versao !== c.versao)) throw mudou();
    return { mes, calc, l };
  }

  private async estaFechado(ex: Executor, tenantId: string, mes: string): Promise<boolean> {
    const r = await ex.execute(sql`select 1 from conciliacao_fechamento where tenant_id = ${tenantId} and mes = ${primeiroDiaDoMes(mes)}::date and reaberto_em is null`);
    return linhasDe(r).length > 0;
  }

  // ── o que cada uma grava ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private async lancarAjuste(tx: Executor, user: AuthUser, mes: string, l: Linha, tipo: TipoDoAjuste, centavos: number, motivo: string): Promise<void> {
    const { id, nome } = quemFaz(user);
    await tx.execute(sql`
      insert into conciliacao_ajuste (tenant_id, unidade_id, mes, chave, canal, tipo, valor_centavos, motivo, versao, criado_por, criado_por_nome)
      values (${user.tenantId}::uuid, ${l.recebivel.unidadeId}::uuid, ${primeiroDiaDoMes(mes)}::date, ${l.recebivel.chave}, ${l.recebivel.canal}, ${tipo}, ${centavos}, ${motivo},
              ${l.versao}, ${id}::uuid, ${nome})`);
  }

  /** O estorno é um lançamento novo, com o valor contrário; o de antes só ganha a hora em que deixou de valer. */
  private async estornar(tx: Executor, user: AuthUser, mes: string, l: Linha, a: AjusteDePe, motivo: string): Promise<void> {
    const { id, nome } = quemFaz(user);
    const feito = await tx.execute(sql`
      with antes as (
        update conciliacao_ajuste set estornado_em = clock_timestamp()
         where id = ${a.id}::uuid and tenant_id = ${user.tenantId} and tipo <> 'estorno' and estornado_em is null
        returning id, chave, canal, unidade_id, valor_centavos
      )
      insert into conciliacao_ajuste (tenant_id, unidade_id, mes, chave, canal, tipo, valor_centavos, motivo, estorna_id, criado_por, criado_por_nome)
      select ${user.tenantId}::uuid, antes.unidade_id, ${primeiroDiaDoMes(mes)}::date, antes.chave, antes.canal, 'estorno', -antes.valor_centavos, ${motivo}, antes.id, ${id}::uuid, ${nome}
        from antes
      returning id`);
    if (!linhasDe(feito).length) throw jaDesfeito('Este ajuste');
  }

  /** Desfaz os casamentos de pé que a condição alcança e devolve cada lançamento à situação que ele tinha em Banco e repasses. */
  private async desfazerCasamentos(tx: Executor, user: AuthUser, quais: SQL, motivo: string | null): Promise<void> {
    const { id, nome } = quemFaz(user);
    const r = await tx.execute(sql`
      update conciliacao_casamento
         set desfeito_em = clock_timestamp(), desfeito_por = ${id}::uuid, desfeito_por_nome = ${nome}, desfeito_motivo = ${motivo}
       where tenant_id = ${user.tenantId} and desfeito_em is null and ${quais}
      returning lancamento_id::text as lancamento_id`);
    for (const { lancamento_id } of linhasDe(r)) {
      const c = await lerLancamento(tx, user.tenantId, lancamento_id, true);
      if (c?.situacao === 'casado')
        await tx.execute(sql`update banco_lancamento set situacao = ${situacaoDoTipo(c.tipo, c.fonte as Fonte)} where id = ${c.id}::uuid and tenant_id = ${user.tenantId}`);
      await tx.execute(sql`
        update repasse_99_semana set lancamento_id = null, casado_em = null, atualizado_em = clock_timestamp()
         where tenant_id = ${user.tenantId} and lancamento_id = ${lancamento_id}::uuid`);
    }
  }

  private async marcar(tx: Executor, user: AuthUser, unidadeId: string | null, chave: string, tipo: TipoDaMarca, dados: Record<string, unknown>): Promise<void> {
    const { id, nome } = quemFaz(user);
    await tx.execute(sql`
      insert into conciliacao_marca (tenant_id, unidade_id, chave, tipo, dados, criado_por, criado_por_nome)
      values (${user.tenantId}::uuid, ${unidadeId}::uuid, ${chave}, ${tipo}, ${JSON.stringify(dados)}::jsonb, ${id}::uuid, ${nome})`);
  }

  /** Tira as anotações de pé da chave: as dos tipos pedidos ou, sem dizer, todas. A linha fica, com a hora em que saiu. */
  private async tirarMarcas(tx: Executor, user: AuthUser, chave: string, tipos: readonly TipoDaMarca[] | null = null): Promise<void> {
    const quais = tipos ? sql`and tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})` : sql``;
    await tx.execute(sql`
      update conciliacao_marca set desfeita_em = clock_timestamp(), desfeita_por = ${user.colaboradorId}::uuid
       where tenant_id = ${user.tenantId} and chave = ${chave} and desfeita_em is null ${quais}`);
  }

  /** `resumoPara`: o endereço que o presidente confirmou. O resumo sai depois, pela fila de `conciliacao-resumo.service.ts`. */
  private async guardarOMes(tx: Executor, user: AuthUser, mes: string, calc: MesCalculado, hoje: string, resumoPara: string | null): Promise<void> {
    const { id, nome } = quemFaz(user);
    const dia = primeiroDiaDoMes(mes);
    const conta = contaDoMes(calc.linhas);
    // O extrato que chega até onde o de todas as lojas chega.
    const ate = [...calc.trechos.values()].map(extratoAte).filter((d): d is string => !!d).sort()[0] ?? null;
    const f = linhasDe(
      await tx.execute(sql`
        insert into conciliacao_fechamento (tenant_id, mes, recebiveis, devia_centavos, caiu_centavos, partes, ajustes, taxas, extrato_ate, fechado_por, fechado_por_nome, resumo_para)
        values (${user.tenantId}::uuid, ${dia}::date, ${conta.recebiveis}, ${conta.deviaCentavos}, ${conta.caiuCentavos}, ${JSON.stringify(conta.partes)}::jsonb, ${aceitosEm(calc.linhas)},
                ${JSON.stringify(taxasDoMes(calc, mes, hoje))}::jsonb, ${ate}::date, ${id}::uuid, ${nome}, ${resumoPara})
        returning id::text as id`),
    )[0];
    const itens = calc.linhas.map((l) => ({
      unidade_id: l.recebivel.unidadeId,
      chave: l.recebivel.chave,
      canal: l.recebivel.canal,
      situacao: l.situacao,
      conta: l.conta,
      devia_centavos: l.deviaCentavos,
      caiu_centavos: l.caiuCentavos,
      lancamentos: [...new Set(l.recebivel.caiu.flatMap((c) => c.lancamentoId ?? []))],
      linha: l,
    }));
    await tx.execute(sql`
      insert into conciliacao_fechamento_item (tenant_id, fechamento_id, unidade_id, chave, canal, situacao, conta, devia_centavos, caiu_centavos, lancamentos, linha)
      select ${user.tenantId}::uuid, ${f.id}::uuid, x.unidade_id, x.chave, x.canal, x.situacao, x.conta, x.devia_centavos, x.caiu_centavos, x.lancamentos, x.linha
        from jsonb_to_recordset(${JSON.stringify(itens)}::jsonb)
          as x(unidade_id uuid, chave text, canal text, situacao text, conta boolean, devia_centavos bigint, caiu_centavos bigint, lancamentos uuid[], linha jsonb)`);
    await tx.execute(sql`update conciliacao_mes set situacao = 'fechado', atualizado_em = clock_timestamp() where tenant_id = ${user.tenantId} and mes = ${dia}::date`);
  }

  /** Depois do commit: a corrente da auditoria trava a empresa, e dentro da transação faria as decisões se atropelarem. Nunca derruba nada. */
  private auditar(user: AuthUser, acao: string, l: Linha | null, detalhe: Record<string, unknown>, unidadeId: string | null = null): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'financeiro',
      acao,
      unidadeId: l?.recebivel.unidadeId ?? unidadeId,
      origem: user.origem ?? 'web',
      entidadeTipo: 'conciliacao',
      detalhe: { ...(l ? { chave: l.recebivel.chave } : {}), ...detalhe },
    });
  }
}
