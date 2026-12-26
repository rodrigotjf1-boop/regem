import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, hojeISO, somarDias } from '../../common/data';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ROTULO_DO_GRUPO, type GrupoDaForma } from '../delivery/acerto-entregador';
import { escopoDe, exigirDisponivel, exigirPresidente, naoAchei, noRetrato, recusa, type Escopo } from './conciliacao.comum';
import {
  acharPedidosDoPix, calcularMes, golpesMarcados, lerFontes, lerLojas, lerProva, lerResumoVaiPara, lerSaidas, lerTrechos, linhasDe, somarPorForma, type Executor, type MesCalculado,
} from './conciliacao.fontes';
import { lerHistorico } from './conciliacao.historico';
import { abrirMes, acoesDe, aoCasar, candidatosACasar, fraseDaReabertura, fraseDoFechado, mesesDoCredito, mesPedido, nomeDoMes, oQueFaltaParaFechar, versaoDoMes, type MesLido } from './conciliacao.mes';
import type { Lancamento } from './conciliacao.montagem';
import {
  contaDoMes,
  debitoDe,
  extratoAte,
  filtrar,
  FORA_DA_CONTA,
  mesAnterior,
  mesDe,
  ordenar,
  PARTES_DO_MES,
  pedeAPessoa,
  primeiroDiaDoMes,
  semExtrato,
  ultimoDiaDoMes,
  type Canal,
  type Linha,
  type Mudanca,
  type Situacao,
  type Trecho,
} from './conciliacao.regras';
import { comoEstaOResumo } from './conciliacao.resumo';
import { deOndeVem, faixaDaGaveta, fraseCurta, perguntaPronta, prazoParaContestar, provaPronta, reais, ROTULO_DA_SITUACAO, ROTULO_DO_CANAL, rotuloDaParte, textoDaBusca, type QuemPergunta } from './conciliacao.textos';
import type { AbrirRecebivelDto, BuscarPixDto, ListarConciliacaoDto } from './dto/conciliacao.dto';

/** Quantos recebíveis por página, quantos em "O que pede você", quantos créditos para casar e quantos meses na lista. */
export const POR_PAGINA = 100;
const NO_QUE_PEDE = 20;
const CANDIDATOS = 20;
const MESES_NA_LISTA = 24;

/** O que a tela mostra de um recebível na lista: tudo pronto, sem conta para ela fazer. */
export interface LinhaDaTela {
  chave: string;
  canal: Canal;
  canalRotulo: string;
  unidadeId: string | null;
  loja: string;
  nome: string;
  detalhe: string;
  situacao: Situacao;
  situacaoRotulo: string;
  frase: string;
  previsto: string | null;
  /** O dia do último movimento, em quantos ele veio e em que contas (o final de cada uma). */
  caiuEm: string | null;
  vezes: number;
  contas: string[];
  /** Nulo = não se sabe (falta o dado, ou entrou sem venda): a tela mostra "—". */
  deviaCentavos: number | null;
  caiuCentavos: number;
  diferencaCentavos: number | null;
  /** O pedaço da diferença que ninguém explicou ainda, com o sinal dele; zero = nada. */
  aExplicarCentavos: number;
  /** Falso = fora da conta do mês (a caminho, sem venda, falta o dado). */
  conta: boolean;
  pede: boolean;
  versao: string;
}

export function paraATela(l: Linha): LinhaDaTela {
  const r = l.recebivel;
  const dias = r.caiu.map((c) => c.dia).sort();
  return {
    chave: r.chave,
    canal: r.canal,
    canalRotulo: ROTULO_DO_CANAL[r.canal],
    unidadeId: r.unidadeId,
    loja: r.loja,
    nome: r.nome,
    detalhe: r.detalhe,
    situacao: l.situacao,
    situacaoRotulo: ROTULO_DA_SITUACAO[l.situacao],
    frase: fraseCurta(l),
    previsto: r.previsto,
    caiuEm: dias[dias.length - 1] ?? null,
    vezes: r.caiu.length,
    contas: [...new Set(r.caiu.flatMap((c) => (c.conta ? [c.conta] : [])))].sort(),
    deviaCentavos: l.deviaCentavos,
    caiuCentavos: l.caiuCentavos,
    diferencaCentavos: l.diferencaCentavos,
    aExplicarCentavos: debitoDe(r, 'falta'),
    conta: l.conta,
    pede: pedeAPessoa(l),
    versao: l.versao,
  };
}

/** A conta do mês como a tela a mostra: as partes da diferença pelo nome e o que fica fora dela. */
export function contaDaTela(linhas: readonly Linha[]) {
  const { partes, ...conta } = contaDoMes(linhas);
  return {
    ...conta,
    partes: PARTES_DO_MES.filter((p) => partes[p] !== 0).map((p) => ({ chave: p, rotulo: rotuloDaParte(p, linhas), centavos: partes[p] })),
    foraDaConta: FORA_DA_CONTA.map((s) => ({ s, xs: linhas.filter((l) => l.situacao === s) }))
      .filter((x) => x.xs.length)
      .map(({ s, xs }) => ({ situacao: s, rotulo: ROTULO_DA_SITUACAO[s], recebiveis: xs.length, caiuCentavos: xs.reduce((t, l) => t + l.caiuCentavos, 0) })),
  };
}

/** A lista com os filtros da tela e a contagem de cada situação. */
export function listaDaTela(linhas: readonly Linha[], q: Pick<ListarConciliacaoDto, 'situacao' | 'canal' | 'busca' | 'pagina'>, porPagina: number) {
  const { linhas: achadas, contagem } = filtrar(linhas, { situacao: q.situacao, canal: q.canal, busca: q.busca }, textoDaBusca);
  const pagina = Number(q.pagina ?? 1);
  return {
    itens: achadas.slice((pagina - 1) * porPagina, pagina * porPagina).map(paraATela),
    total: achadas.length,
    pagina,
    porPagina,
    contagem: contagem.map((c) => ({ ...c, rotulo: c.situacao === 'todas' ? 'Todas' : ROTULO_DA_SITUACAO[c.situacao] })),
  };
}

const creditoDaTela = (c: Lancamento) => ({ id: c.id, dia: c.dia, centavos: c.centavos, conta: c.conta, texto: c.descricao });

/**
 * AS LEITURAS DA CONCILIAÇÃO (CN-1, CN-2, CN-12 a CN-14): o mês, a gaveta, os meses e o Pix devolvido. Só o presidente (CN-13). Tudo num
 * retrato só, e nada aqui grava: abrir a tela não muda nada.
 */
@Injectable()
export class ConciliacaoService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /**
   * O mês inteiro: a conta, o gráfico por canal, o que pede a pessoa e a lista. O filtro de loja vale para tudo; os outros, só para a lista.
   * A tela lê a lista em páginas; o Mister pede a lista inteira numa só, e escolhe dela o que contar (V39).
   */
  async mes(user: AuthUser, unidade: string | null, q: ListarConciliacaoDto, porPagina: number = POR_PAGINA) {
    exigirDisponivel();
    exigirPresidente(user);
    const hoje = hojeISO();
    const mes = mesPedido(q.mes, hoje);
    return noRetrato(this.db, async (ex) => {
      const m = await abrirMes(ex, user.tenantId, mes, hoje);
      const escopo = escopoDe(user, m.calc.dados.lojas, unidade, q.loja ?? null);
      const minhas = m.linhas.filter((l) => escopo.serve(l.recebivel.unidadeId));
      const { canais, ...conta } = contaDaTela(minhas);
      const pedem = ordenar(minhas.filter(pedeAPessoa));
      const porForma = somarPorForma(m.calc.dados.vendasPorForma, mes, escopo.serve);
      const fontes = await lerFontes(ex, user.tenantId, m.calc.dados.lojas);
      const motivos = m.fechamento ? [] : oQueFaltaParaFechar(mes, hoje, m.linhas, m.calc.dados.lojas, m.calc.trechos);

      return {
        mes,
        nome: nomeDoMes(mes),
        hoje,
        situacao: m.fechamento ? ('fechado' as const) : ('aberto' as const),
        fechamento: m.fechamento && this.fechamentoDaTela(m, user),
        /** Vai no "Fechar o mês": é do mês de todas as lojas, com ou sem o filtro. */
        versao: versaoDoMes(m.linhas),
        lojas: m.calc.dados.lojas.filter((l) => l.ativa).map((l) => ({ id: l.id, nome: l.nome })),
        loja: escopo.escolhida,
        conta,
        canais: canais.map((c) => ({ ...c, rotulo: ROTULO_DO_CANAL[c.canal] })),
        vendas: {
          totalCentavos: porForma.reduce((t, f) => t + f.centavos, 0),
          porForma: porForma.map((f) => ({ ...f, rotulo: ROTULO_DO_GRUPO[f.grupo as GrupoDaForma] ?? f.grupo })),
        },
        pedeVoce: { total: pedem.length, itens: pedem.slice(0, NO_QUE_PEDE).map(paraATela) },
        lista: listaDaTela(minhas, q, porPagina),
        leitura: {
          contas: fontes.contas.filter((c) => escopo.serve(c.unidadeId)),
          '99': fontes['99'],
          informados: fontes.informados.filter((i) => escopo.serve(i.unidadeId)),
        },
        /** Só no mês aberto: se dá para fechar e, se não, o que falta. É da empresa inteira: o mês fecha em todas as lojas. */
        fechar: m.fechamento ? null : { pode: motivos.length === 0, motivos, resumoPara: motivos.length ? null : await lerResumoVaiPara(ex, user.tenantId) },
        /** Só no mês fechado: o que a conta de agora daria de diferente. Nada disso foi gravado. */
        mudaria: this.mudancasDaTela(m, escopo),
      };
    });
  }

  /** Um recebível aberto: a conta, a explicação, de onde vem cada número, a prova, o que dá para fazer e o que já aconteceu. */
  async recebivel(user: AuthUser, unidade: string | null, q: AbrirRecebivelDto) {
    exigirDisponivel();
    exigirPresidente(user);
    const hoje = hojeISO();
    const mes = mesPedido(q.mes, hoje);
    return noRetrato(this.db, async (ex) => {
      const m = await abrirMes(ex, user.tenantId, mes, hoje);
      const escopo = escopoDe(user, m.calc.dados.lojas, unidade);
      const l = m.linhas.find((x) => x.recebivel.chave === q.chave && escopo.serve(x.recebivel.unidadeId));
      if (!l) throw naoAchei('Este recebível não está mais neste mês. Atualize a tela.', 'RECEBIVEL_NAO_ENCONTRADO');
      const r = l.recebivel;
      const extrato = r.unidadeId ? extratoAte(m.calc.trechos.get(r.unidadeId) ?? []) : null;
      const quem = await quemPergunta(ex, user.tenantId, r.unidadeId, r.loja);
      const pergunta = perguntaPronta(l, quem);
      const acoes = acoesDe(l, { mesAberto: !m.fechamento, temPergunta: !!pergunta });
      const historico = await lerHistorico(ex, user.tenantId, l, user.colaboradorId);
      const prova = await lerProva(ex, user.tenantId, r, m.calc.dados);
      const creditos = acoes.casar ? await this.creditosParaCasar(ex, user.tenantId, m.calc, l, hoje) : [];
      return {
        mes,
        hoje,
        mesAberto: !m.fechamento,
        /** Até onde vai o extrato da loja dele. */
        extratoAte: extrato,
        linha: {
          ...paraATela(l),
          informadoCentavos: l.informadoCentavos,
          vendCentavos: r.vendCentavos,
          pedidos: r.pedidos,
          de: r.de,
          ate: r.ate,
          partes: r.partes,
          debitos: r.debitos,
          caiu: r.caiu,
          falta: r.falta,
          prazo: r.prazo,
          taxa: r.taxa,
          marcas: r.marcas.map(({ tipo, em, por }) => ({ tipo, em, por })),
          quemCobra: r.extra?.quemCobra ?? null,
        },
        faixa: faixaDaGaveta(l, extrato),
        deOndeVem: deOndeVem(l),
        prova: { frases: provaPronta(l), ...prova },
        /** O texto para a pessoa copiar e mandar pelo canal oficial (CN-14). O Regem não manda nada. */
        pergunta,
        contestar: r.extra?.contestarAte && r.extra.devolvidoEm ? { ate: r.extra.contestarAte, texto: prazoParaContestar(r.extra.devolvidoEm), passou: r.extra.contestarAte < hoje } : null,
        acoes,
        /** `diferencaCentavos`: a que viraria ajuste com o motivo (positiva: caiu a menos). Zero: é o valor esperado. */
        creditos: creditos.map(({ credito, sobra }) => ({ ...creditoDaTela(credito), diferencaCentavos: sobra })),
        desfazer: m.fechamento ? [] : historico.desfazer,
        desmarcarGolpe: !m.fechamento && historico.desmarcarGolpe,
        aconteceu: historico.aconteceu,
      };
    });
  }

  /** Os meses, do mais novo ao mais antigo: em aberto ou fechado, o que falta de extrato, e cada vez que fechou e reabriu. */
  async meses(user: AuthUser) {
    exigirDisponivel();
    exigirPresidente(user);
    const hoje = hojeISO();
    const { tenantId } = user;
    return noRetrato(this.db, async (ex) => {
      const lojas = await lerLojas(ex, tenantId);
      const trechos = await lerTrechos(ex, tenantId);
      const fechamentos = linhasDe(
        await ex.execute(sql`
          select to_char(mes, 'YYYY-MM') as mes, recebiveis, devia_centavos, caiu_centavos, ajustes, fechado_em, fechado_por::text as fechado_por, fechado_por_nome,
                 reaberto_em, reaberto_por::text as reaberto_por, reaberto_por_nome, reaberto_motivo
            from conciliacao_fechamento
           where tenant_id = ${tenantId}
           order by mes, fechado_em, id`),
      );
      const saque = linhasDe(await ex.execute(sql`select min(saque_em)::text as dia from repasse_99_semana where tenant_id = ${tenantId}`))[0]?.dia as string | null;
      const primeiro = [...[...trechos.values()].flatMap((ts) => ts.map((t) => mesDe(t.de))), ...fechamentos.map((f) => f.mes as string), ...(saque ? [mesDe(saque)] : []), mesDe(hoje)].sort()[0];
      const quem = (id: unknown, nome: unknown) => ({ porId: (id as string) ?? null, por: String(nome ?? '').trim() || null });
      const dia = (instante: unknown) => dataNoFuso(new Date(instante as string));

      const pedidos: string[] = [];
      for (let mes = mesDe(hoje); mes >= primeiro && pedidos.length < MESES_NA_LISTA; mes = mesAnterior(mes)) pedidos.push(mes);
      const meses = pedidos.map((mes) => {
        const vezes = fechamentos.filter((f) => f.mes === mes);
        const deUmaVez = vezes.find((f) => !f.reaberto_em);
        // Do mês em curso só se cobra o extrato até ontem: o de hoje ainda não existe.
        const ate = ultimoDiaDoMes(mes) < hoje ? ultimoDiaDoMes(mes) : somarDias(hoje, -1);
        const faltam = deUmaVez || ate < primeiroDiaDoMes(mes) ? [] : lojas.filter((l) => l.ativa && trechos.has(l.id)).flatMap((l) => this.faltas(l.nome, trechos.get(l.id)!, primeiroDiaDoMes(mes), ate));
        const conta = deUmaVez ? { recebiveis: Number(deUmaVez.recebiveis), deviaCentavos: Number(deUmaVez.devia_centavos), caiuCentavos: Number(deUmaVez.caiu_centavos), ajustes: Number(deUmaVez.ajustes) } : null;
        return {
          mes,
          nome: nomeDoMes(mes),
          situacao: deUmaVez ? ('fechado' as const) : ('aberto' as const),
          faltaExtrato: faltam,
          fechamento: conta && {
            em: new Date(deUmaVez.fechado_em).toISOString(),
            ...conta,
            texto: fraseDoFechado({ ...conta, ...quem(deUmaVez.fechado_por, deUmaVez.fechado_por_nome) }, dia(deUmaVez.fechado_em), user.colaboradorId),
          },
          reaberturas: vezes
            .filter((f) => f.reaberto_em)
            .map((f) => {
              const motivo = String(f.reaberto_motivo ?? '');
              return {
                fechadoEm: new Date(f.fechado_em).toISOString(),
                em: new Date(f.reaberto_em).toISOString(),
                motivo,
                texto: fraseDaReabertura({ ...quem(f.reaberto_por, f.reaberto_por_nome), motivo }, dia(f.reaberto_em), user.colaboradorId),
              };
            }),
        };
      });
      return { hoje, meses };
    });
  }

  /** Os pedidos pagos no Pix do cardápio que a pessoa procura para marcar como devolvido por golpe (CN-10), com a saída do extrato. */
  async pix(user: AuthUser, unidade: string | null, q: BuscarPixDto) {
    exigirDisponivel();
    exigirPresidente(user);
    const busca = lerBuscaDoPix(q.busca);
    if (!busca) throw recusa('busca: o número do pedido ou o valor pago.', 'BUSCA_INVALIDA');
    return noRetrato(this.db, async (ex) => {
      const escopo = escopoDe(user, await lerLojas(ex, user.tenantId), unidade);
      const pedidos = await acharPedidosDoPix(ex, user.tenantId, escopo.escolhida, busca, 20);
      const saidas = await lerSaidas(ex, user.tenantId, pedidos.map((p) => p.centavos));
      const marcados = await golpesMarcados(ex, user.tenantId, pedidos.map((p) => p.id));
      return {
        pedidos: pedidos.map((p) => ({
          ...p,
          marcado: marcados.has(p.id),
          /** As saídas do mesmo valor, depois do pagamento: uma delas pode ser a devolução. */
          saidas: saidas.filter((s) => s.centavos === -p.centavos && s.dia >= p.pagoEm && (!p.unidadeId || s.unidadeId === p.unidadeId)).slice(0, 5).map(creditoDaTela),
        })),
      };
    });
  }

  private async creditosParaCasar(ex: Executor, tenantId: string, calc: MesCalculado, l: Linha, hoje: string): Promise<{ credito: Lancamento; sobra: number }[]> {
    const contas = [calc];
    for (const mes of mesesDoCredito(calc.dados.mes, hoje).slice(1)) contas.push(await calcularMes(ex, tenantId, mes, hoje));
    return candidatosACasar(contas, l, CANDIDATOS).flatMap((credito) => {
      const casado = aoCasar(calc, l.recebivel.chave, credito);
      return casado ? [{ credito, sobra: casado.sobra }] : [];
    });
  }

  private faltas(loja: string, trechos: readonly Trecho[], de: string, ate: string) {
    return semExtrato(trechos, de, ate).map((t) => ({ loja, de: t.de, ate: t.ate }));
  }

  private fechamentoDaTela(m: MesLido, user: AuthUser) {
    const f = m.fechamento!;
    const { taxas: _taxas, porId: _porId, por: _por, ...resto } = f;
    return { ...resto, texto: fraseDoFechado(f, dataNoFuso(new Date(f.em)), user.colaboradorId), resumo: comoEstaOResumo(f.resumo) };
  }

  private mudancasDaTela(m: MesLido, escopo: Escopo) {
    if (!m.mudaria.length) return [];
    const nomes = new Map<string, Linha>([...m.linhas, ...m.calc.linhas].map((l) => [l.recebivel.chave, l]));
    const lado = (x: Mudanca['antes']) => x && { situacao: x.situacao, rotulo: ROTULO_DA_SITUACAO[x.situacao], deviaCentavos: x.deviaCentavos, caiuCentavos: x.caiuCentavos };
    return m.mudaria
      .map((x) => ({ x, r: nomes.get(x.chave)!.recebivel }))
      .filter(({ r }) => escopo.serve(r.unidadeId))
      .map(({ x, r }) => ({ chave: x.chave, motivo: x.motivo, nome: r.nome, detalhe: r.detalhe, loja: r.loja, antes: lado(x.antes), agora: lado(x.agora), texto: fraseDaMudanca(x) }));
  }
}

function fraseDaMudanca(x: Mudanca): string {
  const de = (l: NonNullable<Mudanca['antes']>) => `"${ROTULO_DA_SITUACAO[l.situacao]}"${l.caiuCentavos ? `, com ${reais(l.caiuCentavos)} na conta` : ''}`;
  if (x.motivo === 'novo') return `Não estava no fechamento: hoje entraria como ${de(x.agora!)}.`;
  if (x.motivo === 'saiu') return `Estava como ${de(x.antes!)}: hoje não entraria neste mês.`;
  return `Fechou como ${de(x.antes!)}: hoje ficaria ${de(x.agora!)}.`;
}

/** O número do pedido ("#1187", "1187") ou o valor ("86,50", "R$ 86.50", "1.187,00"). Sem vírgula nem ponto, tenta os dois. */
export function lerBuscaDoPix(texto: string): { numero: string | null; centavos: number | null } | null {
  const t = texto.replace(/^R\$\s*/i, '').trim();
  const numero = /^#?[0-9A-Za-z-]{1,20}$/.test(t) ? t.replace(/^#/, '') : null;
  const inteiro = /^(\d{1,3}(?:\.\d{3})+|\d{1,6})(?:,(\d{1,2}))?$/.exec(t);
  const comPonto = /^(\d{1,6})\.(\d{2})$/.exec(t);
  const centavos = comPonto ? Number(comPonto[1]) * 100 + Number(comPonto[2]) : inteiro ? Number(inteiro[1].replace(/\./g, '')) * 100 + Number((inteiro[2] ?? '').padEnd(2, '0')) : null;
  return numero === null && centavos === null ? null : { numero, centavos };
}

/** Quem é a loja no texto que ela manda (CN-14): a empresa, a loja e o CNPJ do cadastro fiscal, se houver. */
export async function quemPergunta(ex: Executor, tenantId: string, unidadeId: string | null, loja: string): Promise<QuemPergunta> {
  const r = await ex.execute(sql`
    select e.nome as empresa,
           (select f.cnpj from fiscal_config f
             where f.tenant_id = e.id and (${unidadeId ? sql`f.unidade_id = ${unidadeId}::uuid or` : sql``} f.unidade_id is null)
             order by (f.unidade_id is null) limit 1) as cnpj
      from empresa e where e.id = ${tenantId}`);
  const x = linhasDe(r)[0];
  const cnpj = String(x?.cnpj ?? '').replace(/[^0-9A-Za-z]/g, '');
  return { empresa: String(x?.empresa ?? '').trim(), loja, cnpj: cnpj || null };
}
