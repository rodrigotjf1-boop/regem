import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { hojeISO, somarDias } from '../../common/data';
import { FUSO_SQL } from '../../common/fuso-sql';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import type { AuthUser } from '../../auth/auth-user';
import { normalizarTexto, resumoComSal, type Fonte } from './mascara';
import { ArquivoRecusado, lerOfx, type ExtratoOfx } from './ofx';
import { PARTES_DO_REPASSE, partesDoRepasse } from '../integracoes/food99/food99-repasses.regras';
import {
  CHAVES_DE_TIPO,
  FONTES,
  SITUACOES,
  TIPOS,
  buracoComVendaEm,
  buracos,
  chavesDaFolga,
  chavesParaProcurar,
  conciliarChaves,
  ateAPosicao,
  contaConfere,
  contaEntreSaldos,
  diasComLancamento,
  fraseDaRecusa,
  fraseSemLancamento,
  prepararLinhas,
  retificacoesDoArquivo,
  situacaoDoTipo,
  type ContaDoSaldo,
  type CorrecaoPreparada,
  type LancamentoPreparado,
  type MovimentoDoSaldo,
  type Situacao,
} from './banco-repasses.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// FINANCEIRO › BANCO E REPASSES (R1 da versão 8 do Mister; protótipo `mockups/regem-mister-v8.html`, aba "Na loja"; mig 499).
// Importar o extrato em OFX, listar, filtrar e dizer o que cada lançamento é. Só o presidente (V8-2: o controller recusa) e só
// na nuvem. A descrição crua e o número da conta NUNCA vão ao banco, ao log, à auditoria nem à IA (V8-3): só existem na memória
// enquanto a importação roda.

const rows = (r: any): any[] => r?.rows ?? r ?? [];
/**
 * O VÍNCULO da prévia (FIN-R9-01, rodada 9): o resumo da loja, da conta que ela tinha e do arquivo conferidos. A gravação recalcula e
 * confere — sem estado guardado: a loja de OUTRA aba (o seletor é um só para as abas) nunca recebe o extrato conferido numa.
 */
export const vinculoDaPrevia = (tenantId: string, unidadeId: string, contaId: string | null, buf: Buffer): string =>
  createHash('sha256')
    .update(`banco-previa|${tenantId}|${unidadeId}|${contaId ?? 'sem-conta'}|${createHash('sha256').update(buf).digest('hex')}`)
    .digest('hex');
/** A gravação sem o vínculo da prévia (rodada 10): só a tela ANTERIOR à rodada 9 manda assim — ela é recarregada. */
export const MSG_EXTRATO_TELA_ANTIGA =
  'Esta tela está desatualizada: recarregue a página e confira o extrato de novo. Nada foi gravado.';
/** O instante ISO em ms (para comparar instantes — FIN-R6-04, rodada 7); sem ele, `null`. */
const ms =(iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const POR_VEZ = 12;
const TETO_DA_PAGINA = 100;
const TETO_DO_DESLOCAMENTO = 1_000_000;
/** Número da consulta: inteiro e não negativo, ou o padrão (`1.5` ou `1e30` no `limit` daria erro 500). */
const inteiroOu = (v: unknown, padrao: number) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : padrao;
};
/** Sem extrato há mais que isto, o Banco deixa de estar "Em dia" na faixa das fontes. */
const DIAS_EM_DIA = 7;
/** A leitura automática da 99 volta de 6 em 6 h: passou de 24 h sem leitura inteira, "antiga". */
const HORAS_DA_99_EM_DIA = 24;
const NOVOS_NA_CONFERENCIA = 20;

export type CasoDoArquivo = 'ok' | 'repetido' | 'outra_conta' | 'nao_abre' | 'buraco';

export interface Filtros {
  /** `ultimo` = o mês do último extrato (quando `de` e `ate` não vêm). */
  periodo?: string;
  de?: string;
  ate?: string;
  situacao?: string;
  fonte?: string;
  busca?: string;
  limite?: string | number;
  deslocamento?: string | number;
}

const dataValida = (d: unknown): d is string =>
  typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

@Injectable()
export class BancoRepassesService {
  private readonly log = new Logger(BancoRepassesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── qual loja ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A loja do extrato. Com "todas as lojas" numa empresa de várias, recusa: a conta é de uma loja (V86). Numa empresa de uma
   * loja, a sessão chega sem loja e é ela. A loja do cabeçalho é conferida na empresa.
   */
  private async lojaDoExtrato(tenantId: string, atual: string | null, ex: any = this.db): Promise<string> {
    const lojas = rows(await ex.execute(sql`select id from unidade where tenant_id = ${tenantId} and deleted_at is null`));
    if (atual) {
      if (!lojas.some((l) => l.id === atual)) throw new BadRequestException('Essa loja não é da sua empresa.');
      return atual;
    }
    if (lojas.length === 1) return lojas[0].id as string;
    if (!lojas.length) throw new BadRequestException('Cadastre a loja antes de importar o extrato.');
    throw new BadRequestException('Escolha a loja no topo da tela: cada loja tem a própria conta.');
  }

  // ── ler o arquivo ────────────────────────────────────────────────────────────────────────────────────────────────

  private lerArquivo(buf: Buffer): { extrato: ExtratoOfx } | { recusa: string } {
    try {
      const extrato = lerOfx(buf);
      // O arquivo só com a exclusão de um lançamento (a retificação DELETE do banco — FIN-R3-08) também vale. E o que traz só o
      // SALDO (o dia sem movimento — FIN-R7-01, rodada 8): passa pelo mesmo fluxo (a posição nova grava; o reenvio é um registro; o
      // conflito na posição). Sem saldo, sem movimento e sem retificação, continua recusado.
      if (!diasComLancamento(extrato).length && !extrato.linhas.some((l) => l.correcao) && extrato.saldoCentavos == null)
        return { recusa: fraseSemLancamento(extrato.recusadas) };
      return { extrato };
    } catch (e) {
      if (e instanceof ArquivoRecusado) return { recusa: fraseDaRecusa(e.motivo) };
      throw e;
    }
  }

  /** Os dias (no fuso da loja) em que a loja vendeu no período: é o que separa "o banco cortou o arquivo" de "a loja estava fechada". */
  private async diasComVenda(tenantId: string, unidadeId: string, de: string, ate: string, ex: any = this.db): Promise<string[]> {
    // No FUSO DA LOJA (`unidade.timezone`; FIN-R1-09, rodada 4): os limites da janela e o dia da venda. Antes era o da operação
    // (Brasília): a venda das 23h30 de Manaus caía no dia seguinte e o trecho sem lançamento passava como "loja fechada". Fuso
    // que o banco não conhece cai no da operação.
    const r = rows(
      await ex.execute(sql`
        with z as (
          select coalesce((select u.timezone from unidade u join pg_timezone_names n on n.name = u.timezone
                            where u.id = ${unidadeId} and u.tenant_id = ${tenantId}), ${FUSO_SQL}) as fuso
        )
        select distinct (c.fechada_em at time zone z.fuso)::date::text as dia
          from comanda c, z
         where c.tenant_id = ${tenantId}
           and (c.unidade_id = ${unidadeId} or c.unidade_id is null)
           and c.status = 'fechada'
           and c.fechada_em >= (${`${de} 00:00:00`}::timestamp at time zone z.fuso)
           and c.fechada_em < (${`${somarDias(ate, 1)} 00:00:00`}::timestamp at time zone z.fuso)`),
    );
    return r.map((x: any) => String(x.dia));
  }

  /**
   * O maior trecho sem lançamento EM QUE a loja vendeu — todos os trechos de 5 dias ou mais, não só o maior (FIN-R1-09), com uma
   * leitura só dos dias de venda do período. A mesma conta no passo 2 e no passo 3 (V74).
   */
  private async buracoComVenda(tenantId: string, unidadeId: string, extrato: ExtratoOfx, ex: any = this.db): Promise<{ de: string; ate: string } | null> {
    const trechos = buracos(diasComLancamento(extrato), extrato.periodoDe, extrato.periodoAte);
    if (!trechos.length) return null;
    const de = trechos.reduce((m, b) => (b.de < m ? b.de : m), trechos[0].de);
    const ate = trechos.reduce((m, b) => (b.ate > m ? b.ate : m), trechos[0].ate);
    const b = buracoComVendaEm(trechos, await this.diasComVenda(tenantId, unidadeId, de, ate, ex));
    return b ? { de: b.de, ate: b.ate } : null;
  }

  // ── passo 2: conferir (não grava nada) ───────────────────────────────────────────────────────────────────────────

  async conferir(tenantId: string, atual: string | null, buf: Buffer) {
    const lido = this.lerArquivo(buf);
    if ('recusa' in lido) return { caso: 'nao_abre' as CasoDoArquivo, motivo: lido.recusa };
    const { extrato } = lido;
    // TODAS as leituras da prévia num RETRATO só (FIN-R8-01, rodada 8): uma transação de leitura REPEATABLE READ, na mesma conexão
    // (V136 — tudo pelo `tx`). Antes eram leituras soltas: uma importação que entrava entre "o que já está na conta" e "os
    // movimentos entre os saldos" contava o +R$ 5 duas vezes (2 linhas novas, R$ 20, e a divergência nos R$ 115 certos).
    return this.db.transaction((tx: any) => this.conferirNoRetrato(tx, tenantId, atual, buf, extrato), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  private async conferirNoRetrato(ex: any, tenantId: string, atual: string | null, buf: Buffer, extrato: ExtratoOfx) {
    const unidadeId = await this.lojaDoExtrato(tenantId, atual, ex);

    const conta = rows(await ex.execute(sql`select id, banco, final, identidade from banco_conta where tenant_id = ${tenantId} and unidade_id = ${unidadeId}`))[0];
    const contaDoArquivo = { banco: extrato.banco, final: extrato.finalDaConta };
    // O sal só é criado ao gravar. Sem ele ainda não há lançamento nenhum: um sal de passagem basta para contar as linhas.
    const salGravado = rows(await ex.execute(sql`select sal from banco_empresa where tenant_id = ${tenantId}`))[0]?.sal as string | undefined;
    const contaDaLoja = conta ? { banco: conta.banco as string, final: conta.final as string } : null;
    if (conta && (conta.final !== extrato.finalDaConta || conta.banco !== extrato.banco)) {
      return { caso: 'outra_conta' as CasoDoArquivo, conta: contaDoArquivo, contaDaLoja };
    }
    // O mesmo banco e o mesmo final, mas OUTRA conta (a identidade não bate — decisão do dono, rodada 2 do Financeiro).
    // Com a agência declarada (FIN-R3-09, rodada 4) — e a conta de antes, cadastrada sem ela, continua reconhecida.
    if (conta?.identidade && salGravado && !contaConfere(conta.identidade as string, extrato.identidade(salGravado)).confere) {
      return { caso: 'outra_conta' as CasoDoArquivo, conta: contaDoArquivo, contaDaLoja, mesmoFinal: true };
    }
    const sal = salGravado ?? randomBytes(32).toString('hex');
    const { lancamentos, informativas, correcoes, marcas } = prepararLinhas(sal, extrato);
    // As retificações do banco (FIN-R3-08): a mesma conta da gravação (V74).
    const retificar = await this.retificacoes(ex, (conta?.id as string | undefined) ?? null, correcoes, lancamentos);
    if (retificar.recusa) return { caso: 'nao_abre' as CasoDoArquivo, motivo: fraseDaRecusa('retificacao') };

    // O que já está no banco: a MESMA conta da importação (V74) — pela chave e, no FITID repetido, pelo conteúdo (FIN-R2-34).
    const existentes = conta ? await this.jaGravadas(ex, conta.id as string, lancamentos) : new Map<string, string>();
    const conciliadosDaPrevia = conciliarChaves(lancamentos, existentes);
    // O original que chega DEPOIS da correção do banco não é novo: entra já fora da conta (FIN-R3-08, rodada 5).
    const novos = conciliadosDaPrevia
      .filter((x, i) => !x.jaEsta && !retificar.chegamCorrigidos.has(i))
      .map((x) => x.lancamento);
    const chegamCorrigidos = conciliadosDaPrevia.filter((x, i) => !x.jaEsta && retificar.chegamCorrigidos.has(i)).length;
    const saem = retificar.aplicar.reduce((s, a) => s + a.valor, 0);

    const arquivoHash = salGravado ? resumoComSal(salGravado, buf) : null;
    const anterior = conta && arquivoHash
      ? rows(await ex.execute(sql`
          select min(criado_em) as em from banco_importacao where conta_id = ${conta.id} and arquivo_hash = ${arquivoHash}`))[0]?.em
      : null;

    const buraco = await this.buracoComVenda(tenantId, unidadeId, extrato, ex);

    // A EXCLUSÃO do banco cujo original ainda não está na conta (FIN-R3-08, rodada 6): a marca dela não está gravada — o arquivo não
    // é "repetido" (antes a prévia dizia que era, a tela só oferecia fechar, e o original de R$ 100 importado depois ficava valendo).
    const exclusoesARegistrar = conta && marcas.length ? marcas.length - (await this.jaGravadas(ex, conta.id as string, marcas)).size : marcas.length;

    const saldoAnterior = conta ? await this.saldoAnterior(conta.id as string, extrato, ex) : null;
    const fechamento = await this.contaDoSaldo(ex, conta ? (conta.id as string) : null, saldoAnterior, extrato, conciliadosDaPrevia, retificar);
    // O SALDO do arquivo é novidade (FIN-R7-01, rodada 7): a posição dele ainda não tem saldo gravado — o arquivo não é "repetido".
    const saldo = await this.saldoDoArquivo(ex, (conta?.id as string | undefined) ?? null, extrato);

    const caso: CasoDoArquivo =
      novos.length === 0 && retificar.aplicar.length === 0 && chegamCorrigidos === 0 && exclusoesARegistrar === 0 && !saldo.novo
        ? 'repetido'
        : buraco
          ? 'buraco'
          : 'ok';
    // A LOJA que esta prévia conferiu e o VÍNCULO dela (FIN-R9-01, rodada 9): a tela mostra a loja e manda os dois na gravação.
    const nomeDaLoja = rows(await ex.execute(sql`select nome from unidade where id = ${unidadeId} and tenant_id = ${tenantId}`))[0]?.nome as string | undefined;
    return {
      caso,
      conta: contaDoArquivo,
      loja: { id: unidadeId, nome: nomeDaLoja ?? '' },
      vinculo: vinculoDaPrevia(tenantId, unidadeId, (conta?.id as string | undefined) ?? null, buf),
      periodo: { de: extrato.periodoDe, ate: extrato.periodoAte },
      total: lancamentos.length,
      // Os que JÁ estão na conta (rodada 7: antes era "o total menos os novos", e o que chega já corrigido contava como repetido).
      jaEstavam: conciliadosDaPrevia.filter((x) => x.jaEsta).length,
      novos: novos.length,
      // O saldo do arquivo que fica gravado (a posição é nova) e o que CONFLITA com o já gravado na mesma posição (FIN-R7-01).
      saldoARegistrar: saldo.novo,
      saldoConflito: saldo.conflito ? { gravado: saldo.conflito.gravado, arquivo: extrato.saldoCentavos } : null,
      // As linhas que a retificação do banco vai trocar ou excluir (saem da conta).
      corrigidos: retificar.aplicar.length,
      // Os lançamentos que chegam depois da correção do banco já gravada: entram já fora da conta (FIN-R3-08, rodada 5).
      chegamCorrigidos,
      // As exclusões do banco que ficam registradas (a marca), mesmo sem o original na conta (FIN-R3-08, rodada 6).
      exclusoesARegistrar,
      recusados: extrato.recusadas,
      informativas,
      saldoFinal: extrato.saldoCentavos,
      saldoAnterior: saldoAnterior?.centavos ?? null,
      fecha: fechamento.fecha,
      // A conta que a tela mostra quando fecha (FIN-R5-07): anterior + entradas − saídas + retificação = final, em centavos.
      contaDoSaldo: fechamento.conta,
      retificacao: -saem || 0,
      entradasNovas: novos.filter((x) => x.valor > 0).reduce((s, x) => s + x.valor, 0),
      saidasNovas: -novos.filter((x) => x.valor < 0).reduce((s, x) => s + x.valor, 0),
      buraco,
      jaEntrouEm: anterior ? new Date(anterior as string).toISOString() : null,
      novosLista: novos.slice(0, NOVOS_NA_CONFERENCIA).map((x) => ({ data: x.data, descricao: x.descricao, valor: x.valor })),
    };
  }

  /**
   * As linhas da conta que o arquivo pode repetir: chave → `descricao_hash`. Duas leituras: as chaves de cada linha (e as posições
   * do grupo de FITID até o tamanho dele no arquivo) e, só nos grupos em que o banco já tem mais, a folga (FIN-R2-34).
   */
  private async jaGravadas(executor: any, contaId: string, lancamentos: LancamentoPreparado[]): Promise<Map<string, string>> {
    const existentes = new Map<string, string>();
    const procuradas = new Set<string>();
    const procurar = async (chaves: string[]) => {
      const novas = chaves.filter((c) => !procuradas.has(c));
      for (const c of novas) procuradas.add(c);
      if (!novas.length) return;
      const achadas = rows(
        await executor.execute(sql`
          select l.chave, l.descricao_hash
            from jsonb_to_recordset(${JSON.stringify(novas.map((chave) => ({ chave })))}::jsonb) as x(chave text)
            join banco_lancamento l on l.conta_id = ${contaId} and l.chave = x.chave`),
      );
      for (const a of achadas) existentes.set(a.chave as string, String(a.descricao_hash ?? ''));
    };
    await procurar(chavesParaProcurar(lancamentos));
    // A folga anda página a página até o fim de cada grupo (FIN-R2-34, rodada 3): a página dobra a cada vez, então 20 voltas
    // cobrem mais de 20 milhões de posições — o teto só existe para a rotina nunca girar sem fim.
    for (let pagina = 0; pagina < 20; pagina++) {
      const mais = chavesDaFolga(lancamentos, existentes, procuradas);
      if (!mais.length) break;
      await procurar(mais);
    }
    return existentes;
  }

  /**
   * As RETIFICAÇÕES do arquivo contra o que a conta já tem (FIN-R3-08, rodada 4) — a mesma conta na prévia e na gravação (V74).
   * Cada correção acha a linha original pelo resumo do FITID: uma só, ainda valendo → `aplicar`; já retificada → nada (aplicada uma
   * vez); duas ou mais → ambígua (recusa); nenhuma → o original nunca entrou (nada a trocar) — SALVO se a conta tem linhas de antes
   * da mig 526 (sem o FITID guardado) nos 90 dias antes da correção: aí ele pode ser uma delas e a correção é recusada (a frase manda
   * conferir e pedir a exclusão).
   */
  private async retificacoes(
    executor: any,
    contaId: string | null,
    correcoes: CorrecaoPreparada[],
    lancamentos: LancamentoPreparado[] = [],
  ): Promise<{
    recusa: boolean;
    aplicar: { original: string; valor: number; data: string; instante: string | null; correcao: CorrecaoPreparada }[];
    /**
     * Os lançamentos do arquivo que chegam JÁ corrigidos (o índice → a correção que os tira, o dia e o instante dela — o efeito na
     * conta do saldo): pela correção já gravada na conta (`por` = o id da substituta) ou por outra linha do MESMO arquivo
     * (`porIndice` = a substituta do arquivo; a ligação se grava depois da inserção).
     */
    chegamCorrigidos: Map<number, { acao: 'REPLACE' | 'DELETE'; por: string | null; porIndice: number | null; dia: string; instante: string | null }>;
    /** As correções do arquivo cujo original não está na conta NEM no arquivo (nunca importado): o efeito não se sabe. */
    semOriginal: CorrecaoPreparada[];
  }> {
    const chegamCorrigidos = new Map<number, { acao: 'REPLACE' | 'DELETE'; por: string | null; porIndice: number | null; dia: string; instante: string | null }>();
    const recusa = { recusa: true, aplicar: [], chegamCorrigidos, semOriginal: [] };
    // O GRAFO das retificações (FIN-R3-08, rodada 7): as correções do PRÓPRIO arquivo (o original e os dois ajustes no mesmo OFX —
    // antes, as duas substitutas ficavam valendo) e as já gravadas na conta, juntas.
    const doArquivo = retificacoesDoArquivo(lancamentos, correcoes);
    if (doArquivo.ambigua) return recusa;
    // O ORIGINAL que chega depois da correção (FIN-R3-08, rodada 5): a correção já gravada na conta (a substituta ou a marca da
    // exclusão) aponta o FITID dele — ele entra já fora da conta. Duas correções DIFERENTES para o mesmo FITID = ambígua (recusa) — a
    // mesma correção vista no arquivo e na conta (o reenvio) é uma só (pela chave da linha que corrige).
    // A CADEIA (FIN-R3-08, rodada 6): a SUBSTITUTA também é procurada — a de R$ 80 que o banco já trocou pela de R$ 60 entra fora da
    // conta, em qualquer ordem dos arquivos. Só não se procura a correção que aponta o PRÓPRIO FITID (o banco que repete o FITID na
    // substituta): ela acharia a si mesma.
    const comFitid = lancamentos
      .map((l, i) => ({ i, r: l.fitidResumo }))
      .filter((x) => x.r && lancamentos[x.i].corrige?.de !== x.r);
    const correcoesGravadas =
      contaId && comFitid.length
        ? rows(
            await executor.execute(sql`
              select l.id, l.chave, l.corrige_resumo, l.corrige_acao, l.data::text as data, l.instante
                from jsonb_to_recordset(${JSON.stringify([...new Set(comFitid.map((x) => x.r))].map((de) => ({ de })))}::jsonb) as x(de text)
                join banco_lancamento l on l.conta_id = ${contaId} and l.corrige_resumo = x.de`),
          )
        : [];
    for (const { i, r } of comFitid) {
      const delas = correcoesGravadas.filter((c) => c.corrige_resumo === r);
      const noArquivo = doArquivo.corrigidos.get(i);
      const quem = new Set([...delas.map((c) => String(c.chave)), ...(noArquivo ? [noArquivo.chave ?? `arquivo|${i}`] : [])]);
      if (quem.size > 1) return recusa;
      if (delas.length === 1)
        chegamCorrigidos.set(i, {
          acao: delas[0].corrige_acao as 'REPLACE' | 'DELETE',
          por: delas[0].corrige_acao === 'REPLACE' ? (delas[0].id as string) : null,
          porIndice: null,
          dia: String(delas[0].data).slice(0, 10),
          instante: delas[0].instante ? new Date(delas[0].instante).toISOString() : null,
        });
      else if (noArquivo)
        chegamCorrigidos.set(i, { acao: noArquivo.acao, por: null, porIndice: noArquivo.acao === 'REPLACE' ? noArquivo.porIndice : null, dia: noArquivo.dia, instante: noArquivo.instante });
    }
    if (!correcoes.length) return { recusa: false, aplicar: [], chegamCorrigidos, semOriginal: [] };
    // O original que está no próprio arquivo não é "desconhecido" (ele entra já corrigido, acima).
    const noProprioArquivo = new Set(lancamentos.map((l) => l.fitidResumo).filter((x): x is string => !!x));
    if (!contaId) return { recusa: false, aplicar: [], chegamCorrigidos, semOriginal: correcoes.filter((c) => !noProprioArquivo.has(c.de)) };
    const achadas = rows(
      await executor.execute(sql`
        select l.id, l.fitid_resumo, l.valor_centavos, l.data::text as data, l.instante, l.retificado_em
          from jsonb_to_recordset(${JSON.stringify([...new Set(correcoes.map((c) => c.de))].map((de) => ({ de })))}::jsonb) as x(de text)
          join banco_lancamento l on l.conta_id = ${contaId} and l.fitid_resumo = x.de`),
    );
    const menorDia = correcoes.reduce((m, c) => (c.dia < m ? c.dia : m), correcoes[0].dia);
    const temAntigas = !!rows(
      await executor.execute(sql`
        select 1 from banco_lancamento where conta_id = ${contaId} and fitid_resumo is null and data >= ${menorDia}::date - 90 limit 1`),
    )[0];
    const aplicar: { original: string; valor: number; data: string; instante: string | null; correcao: CorrecaoPreparada }[] = [];
    const semOriginal: CorrecaoPreparada[] = [];
    for (const c of correcoes) {
      const delas = achadas.filter((a) => a.fitid_resumo === c.de);
      if (delas.length > 1) return recusa;
      if (delas.length === 1) {
        if (!delas[0].retificado_em)
          aplicar.push({
            original: delas[0].id as string,
            valor: Number(delas[0].valor_centavos),
            data: String(delas[0].data).slice(0, 10),
            instante: delas[0].instante ? new Date(delas[0].instante).toISOString() : null,
            correcao: c,
          });
        continue;
      }
      if (noProprioArquivo.has(c.de)) continue;
      if (temAntigas) return recusa;
      semOriginal.push(c);
    }
    return { recusa: false, aplicar, chegamCorrigidos, semOriginal };
  }

  /**
   * O saldo anterior: o do INSTANTE mais recente entre as importações da conta (FIN-R4-07, rodada 5 — antes valia o dia e, no empate,
   * a ordem de importação: o das 08h importado depois do das 18h virava o "anterior"). O saldo SEM hora (os de antes da mig 528 e o
   * arquivo que só dá o dia) vale o FIM do dia no fuso da operação; no empate, a importação mais nova.
   */
  private async saldoAnterior(
    contaId: string,
    extrato?: Pick<ExtratoOfx, 'saldoCentavos' | 'saldoEm' | 'saldoInstante'>,
    executor: any = this.db,
  ): Promise<{ centavos: number; em: string; comHora: boolean; instante: number | null } | null> {
    // A posição do saldo de uma importação: o instante, ou o FIM do dia (o saldo sem hora).
    const posicao = sql`coalesce(saldo_instante, ((saldo_em + 1)::timestamp - interval '1 millisecond') at time zone ${FUSO_SQL})`;
    // Com o saldo do arquivo: o anterior é o de posição ANTES da dele (FIN-R6-04, rodada 6) — o reenvio do mesmo arquivo (ou o de
    // posição igual) não é "anterior" de si mesmo, e o arquivo antigo que chega depois compara com o saldo de antes dele.
    const antesDe =
      extrato?.saldoCentavos != null && extrato.saldoEm
        ? sql`and ${posicao} < coalesce(${extrato.saldoInstante}::timestamptz, ((${extrato.saldoEm}::date + 1)::timestamp - interval '1 millisecond') at time zone ${FUSO_SQL})`
        : sql``;
    const r = rows(
      await executor.execute(sql`
        select saldo_centavos, saldo_em::text as saldo_em, (extract(epoch from saldo_instante) * 1000)::float8 as instante_ms,
               (saldo_instante is not null and (saldo_instante at time zone ${FUSO_SQL})::time < time '23:59') as com_hora
          from banco_importacao
         where conta_id = ${contaId} and saldo_centavos is not null and saldo_em is not null ${antesDe}
         order by ${posicao} desc, criado_em desc
         limit 1`),
    )[0];
    return r
      ? { centavos: Number(r.saldo_centavos), em: r.saldo_em as string, comHora: r.com_hora === true, instante: r.instante_ms != null ? Number(r.instante_ms) : null }
      : null;
  }

  /**
   * O SALDO do arquivo é novidade na conta? (FIN-R7-01, rodada 7) — a POSIÇÃO dele (o instante, ou o fim do dia) ainda não tem saldo
   * gravado. Antes só os lançamentos contavam: o arquivo com o crédito já importado (sem saldo) e o saldo de R$ 105 era "repetido",
   * caía em "nada novo" e a posição do saldo nunca ficava — o próximo arquivo não tinha com o que comparar. A mesma posição com OUTRO
   * saldo é `conflito` (o banco deu dois valores para o mesmo momento): não é gravado, e a tela diz.
   */
  private async saldoDoArquivo(
    executor: any,
    contaId: string | null,
    extrato: Pick<ExtratoOfx, 'saldoCentavos' | 'saldoEm' | 'saldoInstante'>,
  ): Promise<{ novo: boolean; conflito: { gravado: number } | null }> {
    if (extrato.saldoCentavos == null || !extrato.saldoEm) return { novo: false, conflito: null };
    if (!contaId) return { novo: true, conflito: null };
    const posicao = sql`coalesce(saldo_instante, ((saldo_em + 1)::timestamp - interval '1 millisecond') at time zone ${FUSO_SQL})`;
    const naPosicao = rows(
      await executor.execute(sql`
        select distinct saldo_centavos::bigint as saldo
          from banco_importacao
         where conta_id = ${contaId} and saldo_centavos is not null and saldo_em is not null
           and ${posicao} = coalesce(${extrato.saldoInstante}::timestamptz, ((${extrato.saldoEm}::date + 1)::timestamp - interval '1 millisecond') at time zone ${FUSO_SQL})`),
    ).map((x: any) => Number(x.saldo));
    if (!naPosicao.length) return { novo: true, conflito: null };
    const outro = naPosicao.find((s) => s !== extrato.saldoCentavos);
    return { novo: false, conflito: outro != null ? { gravado: outro } : null };
  }

  /**
   * Os movimentos da conta para a conta do saldo entre o anterior (`de`, exclusive) e o do arquivo (`ate`) — FIN-R6-04 e FIN-R5-06,
   * rodada 6: os que JÁ estão na conta (até os que entraram num extrato sem saldo), com o dia em que a correção do banco os tirou
   * (o da substituta, ou o da marca da exclusão): os de data no intervalo e os corrigidos no intervalo. As linhas-marca não contam.
   */
  private async movimentosGravados(
    ex: any,
    contaId: string,
    de: string,
    ate: string,
  ): Promise<{ id: string; data: string; instante: number | null; valor: number; fim: string | null; fimInstante: number | null; retificado: boolean }[]> {
    // A faixa vai de UM DIA antes do anterior a UM DIA depois do saldo do arquivo (FIN-R6-04, rodadas 7 e 8): o dia ESCRITO no OFX é o
    // do fuso de cada linha — a linha das 01h UTC de 11/11 e o saldo das 23h20 de Brasília de 10/11 se cruzam (até 14 h de fuso cabem
    // num dia). Quem decide a relação no tempo é
    // `contaEntreSaldos`, pelo INSTANTE (e, só com o dia, pelo dia; sem a hora indispensável, "os dados não bastam").
    return rows(
      await ex.execute(sql`
        select l.id, l.data::text as data, (extract(epoch from l.instante) * 1000)::float8 as instante_ms, l.valor_centavos::bigint as valor,
               l.retificado_em is not null as retificado, coalesce(s.data, m.data)::text as fim,
               (extract(epoch from (case when s.id is not null then s.instante else m.instante end)) * 1000)::float8 as fim_instante_ms
          from banco_lancamento l
          left join banco_lancamento s on s.id = l.retificado_por
          left join lateral (
            select mk.data, mk.instante from banco_lancamento mk
             where mk.conta_id = l.conta_id and mk.corrige_resumo = l.fitid_resumo and mk.corrige_acao = 'DELETE'
             order by mk.data
             limit 1) m on l.retificacao = 'DELETE' and l.fitid_resumo is not null
         where l.conta_id = ${contaId}
           and l.corrige_acao is distinct from 'DELETE'
           and ((l.data >= ${de}::date - 1 and l.data <= ${ate}::date + 1)
                or (l.retificado_em is not null
                    and ((coalesce(s.data, m.data) is null and l.data <= ${ate}::date + 1)
                         or (coalesce(s.data, m.data) >= ${de}::date - 1 and coalesce(s.data, m.data) <= ${ate}::date + 1))))`),
    ).map((r: any) => ({
      id: String(r.id),
      data: String(r.data).slice(0, 10),
      instante: r.instante_ms != null ? Number(r.instante_ms) : null,
      valor: Number(r.valor),
      fim: r.fim ? String(r.fim).slice(0, 10) : null,
      fimInstante: r.fim_instante_ms != null ? Number(r.fim_instante_ms) : null,
      retificado: r.retificado === true,
    }));
  }

  /**
   * "A conta fecha": saldo anterior + os movimentos ENTRE os dois saldos − o que a retificação do banco tira = saldo do arquivo.
   * - Só os movimentos até o DIA do saldo do arquivo (FIN-R5-06, rodada 5: somavam também os de depois — o crédito do dia 12 entrava
   *   na conta de um saldo do dia 11). O saldo que só dá o dia vale o fim dele (o movimento do dia entra).
   * - O saldo com HORA no meio do dia e movimento NAQUELE dia: a ordem dentro do dia não se sabe — `null` (os dados não bastam).
   * - Movimento novo no dia (ou antes) do saldo anterior: também `null`.
   * Devolve a conta usada (FIN-R5-07: a tela mostra a equação com o efeito da retificação, que antes não aparecia).
   * Rodada 6 (FIN-R6-04 e FIN-R5-06): os movimentos são TODOS os da conta entre os dois saldos, cada um uma vez — os que já estavam
   * (o extrato sem saldo, o arquivo cumulativo, o reenvio) e os que chegam —, e a correção do banco vale pelo DIA dela
   * (`contaEntreSaldos`, a regra pura).
   */
  private async contaDoSaldo(
    ex: any,
    contaId: string | null,
    anterior: { centavos: number; em: string; comHora: boolean; instante: number | null } | null,
    extrato: ExtratoOfx,
    conciliados: { lancamento: LancamentoPreparado; jaEsta: boolean }[],
    retificar: Awaited<ReturnType<BancoRepassesService['retificacoes']>>,
  ): Promise<{ fecha: boolean | null; conta: ContaDoSaldo | null }> {
    if (!contaId || !anterior || extrato.saldoCentavos === null || !extrato.saldoEm) return { fecha: null, conta: null };
    const de = anterior.em;
    const ate = extrato.saldoEm;
    // O que JÁ está na conta (FIN-R6-04: o +5 do extrato sem saldo contava fora) — cada um uma vez, pelo id.
    const porId = new Map<string, MovimentoDoSaldo>();
    for (const g of await this.movimentosGravados(ex, contaId, de, ate))
      porId.set(g.id, { data: g.data, instante: g.instante, valor: g.valor, fim: g.fim, fimInstante: g.fimInstante, fimDesconhecido: g.retificado && !g.fim });
    // O que a correção DESTE arquivo tira da conta: o efeito é o dia da correção (FIN-R5-06, rodada 6 — a substituta do dia 12 não
    // tira o original da conta de um saldo do dia 11).
    for (const a of retificar.aplicar)
      porId.set(a.original, { data: a.data, instante: ms(a.instante), valor: a.valor, fim: a.correcao.dia, fimInstante: ms(a.correcao.instante) });
    const movimentos: MovimentoDoSaldo[] = [...porId.values()];
    // O que chega neste arquivo (e o que chega já corrigido, com o dia da correção gravada).
    conciliados.forEach((x, i) => {
      if (x.jaEsta) return;
      const corrigido = retificar.chegamCorrigidos.get(i);
      movimentos.push({
        data: x.lancamento.data,
        instante: ms(x.lancamento.instante),
        valor: x.lancamento.valor,
        novo: true,
        fim: corrigido?.dia ?? null,
        fimInstante: ms(corrigido?.instante),
      });
    });
    // A correção cujo original não está na conta e vale depois do saldo anterior: o efeito até o saldo do arquivo não se sabe.
    const posicaoAnterior = { dia: de, comHora: anterior.comHora, instante: anterior.instante };
    const indeterminado = retificar.semOriginal.some((c) => ateAPosicao(c.dia, ms(c.instante), posicaoAnterior) !== true);
    return contaEntreSaldos(
      { centavos: anterior.centavos, dia: de, comHora: anterior.comHora, instante: anterior.instante },
      { centavos: extrato.saldoCentavos, dia: ate, comHora: extrato.saldoComHora, instante: ms(extrato.saldoInstante) },
      movimentos,
      indeterminado,
    );
  }

  // ── passo 3: gravar tudo numa transação ──────────────────────────────────────────────────────────────────────────

  async importar(user: AuthUser, atual: string | null, buf: Buffer, previa: { loja?: string; vinculo?: string }) {
    const tenantId = user.tenantId;
    const lido = this.lerArquivo(buf);
    if ('recusa' in lido) throw new BadRequestException(`Não consegui abrir esse arquivo. ${lido.recusa} Nada foi gravado.`);
    const { extrato } = lido;
    // O VÍNCULO DA PRÉVIA É OBRIGATÓRIO (FIN-R9-01, rodadas 9 e 10): sem ele a gravação voltava à loja do cabeçalho — o seletor é um
    // só para as abas, e a aba com a TELA ANTERIOR (que não manda a loja nem o vínculo) ainda aberta gravava o extrato da loja A na B
    // (o crédito, o saldo e a conta de B). Faltando, 409 com código próprio, sem gravar nada: a tela antiga é recarregada.
    if (!previa?.vinculo)
      throw new ConflictException({ statusCode: 409, code: 'EXTRATO_TELA_ANTIGA', message: MSG_EXTRATO_TELA_ANTIGA });
    // A LOJA DA PRÉVIA (rodada 9): a que a prévia conferiu (conferida na empresa), nunca a do seletor de outra aba.
    const unidadeId = await this.lojaDoExtrato(tenantId, previa.loja ?? atual);
    // O VÍNCULO: a loja, a conta que ela tinha e o arquivo de agora × os da prévia. Diferente = 409 e nova conferência.
    const contaAntes = (rows(await this.db.execute(sql`select id from banco_conta where tenant_id = ${tenantId} and unidade_id = ${unidadeId}`))[0]?.id ??
      null) as string | null;
    if (vinculoDaPrevia(tenantId, unidadeId, contaAntes, buf) !== previa.vinculo)
      throw new ConflictException('A loja, a conta ou o arquivo mudou depois da conferência. Confira o arquivo de novo antes de importar. Nada foi gravado.');

    // Ler o que depende do banco ANTES da transação: o trecho sem lançamento consulta as vendas, que não precisam de trava.
    const buraco = await this.buracoComVenda(tenantId, unidadeId, extrato);

    const r = await repetirNoImpasse(
      () =>
        this.db.transaction(async (tx: any) => {
          // O sal e a conta nascem aqui, com `on conflict`: dois envios juntos ficam com o mesmo sal e a mesma conta.
          await tx.execute(sql`insert into banco_empresa (tenant_id, sal) values (${tenantId}, ${randomBytes(32).toString('hex')}) on conflict (tenant_id) do nothing`);
          const sal = rows(await tx.execute(sql`select sal from banco_empresa where tenant_id = ${tenantId}`))[0].sal as string;
          await tx.execute(sql`
            insert into banco_conta (tenant_id, unidade_id, banco, final, identidade)
            values (${tenantId}, ${unidadeId}, ${extrato.banco}, ${extrato.finalDaConta}, ${extrato.identidade(sal)})
            on conflict (tenant_id, unidade_id) do nothing`);
          // A CONTA TRAVADA antes de qualquer leitura (FIN-R3-08 e FIN-R7-01, rodada 7): duas importações da mesma conta se
          // serializam — a que espera relê tudo (correções, lançamentos, a posição do saldo) com o que a outra gravou. Antes a trava
          // vinha DEPOIS de decidir: o envio do original lia antes do commit da correção, gravava depois e ficava valendo; e dois
          // envios do mesmo saldo gravavam duas posições.
          const conta = rows(
            await tx.execute(sql`select id, banco, final, identidade from banco_conta where tenant_id = ${tenantId} and unidade_id = ${unidadeId} for update`),
          )[0];
          if (conta.final !== extrato.finalDaConta || conta.banco !== extrato.banco) {
            throw new ConflictException(`Esse arquivo é da conta final ${extrato.finalDaConta}, e a loja usa a conta final ${conta.final}. Nada foi gravado.`);
          }
          // A IDENTIDADE da conta (decisão do dono, rodada 2 do Financeiro): o mesmo banco e o mesmo final não bastam. A conta de
          // antes (sem identidade) ganha a deste arquivo — o vínculo do cadastro antigo; se outra importação a gravou junto, ela
          // é relida (a gravação condicional espera a outra terminar) e conferida.
          const idDoArquivo = extrato.identidade(sal);
          let idDaConta = conta.identidade as string | null;
          if (!idDaConta) {
            const gravou = rows(
              await tx.execute(sql`update banco_conta set identidade = ${idDoArquivo} where id = ${conta.id} and identidade is null returning identidade`),
            )[0];
            idDaConta = (gravou?.identidade as string | undefined) ?? (rows(await tx.execute(sql`select identidade from banco_conta where id = ${conta.id}`))[0]?.identidade as string);
          }
          // Com a agência (FIN-R3-09, rodada 4): a conta de antes, sem a agência, é fixada na do primeiro extrato que a traz — daí em
          // diante, a mesma instituição e o mesmo número com OUTRA agência é outra conta. A que nunca manda agência segue igual.
          const confere = contaConfere(idDaConta, idDoArquivo);
          if (confere.fixar) {
            const fixou = rows(
              await tx.execute(sql`update banco_conta set identidade = ${confere.fixar} where id = ${conta.id} and identidade = ${idDaConta} returning identidade`),
            )[0];
            idDaConta = (fixou?.identidade as string | undefined) ?? (rows(await tx.execute(sql`select identidade from banco_conta where id = ${conta.id}`))[0]?.identidade as string);
          }
          if (!contaConfere(idDaConta, idDoArquivo).confere) {
            throw new ConflictException(`Esse arquivo é de outra conta do mesmo banco, que também termina em ${extrato.finalDaConta}. Nada foi gravado.`);
          }

          const { lancamentos: preparados, correcoes, marcas } = prepararLinhas(sal, extrato);
          // As retificações do banco (FIN-R3-08): o GRAFO do arquivo e da conta, lido com a conta já TRAVADA (acima) — a mesma conta
          // da prévia, aplicadas uma vez só.
          const retificar = await this.retificacoes(tx, conta.id as string, correcoes, preparados);
          if (retificar.recusa) throw new BadRequestException(`Não consegui abrir esse arquivo. ${fraseDaRecusa('retificacao')} Nada foi gravado.`);
          // A chave de cada linha depois de conferir o que já está na conta (FIN-R2-34); o que já está não entra de novo.
          const existentes = await this.jaGravadas(tx, conta.id as string, preparados);
          const conciliados = conciliarChaves(preparados, existentes);
          const lancamentos = conciliados.map((x) => x.lancamento);
          const aInserir = conciliados.filter((x) => !x.jaEsta).map((x) => x.lancamento);
          const arquivoHash = resumoComSal(sal, buf);
          // O SALDO do arquivo (FIN-R7-01, rodada 7): novidade quando a posição ainda não tem saldo; a mesma posição com outro valor
          // é conflito — o desta importação não fica gravado (o primeiro vale) e a resposta diz.
          const saldo = await this.saldoDoArquivo(tx, conta.id as string, extrato);
          const gravaSaldo = !saldo.conflito;
          const imp = rows(
            await tx.execute(sql`
              insert into banco_importacao (tenant_id, unidade_id, conta_id, arquivo_hash, periodo_de, periodo_ate, linhas_arquivo, recusados,
                                            saldo_centavos, saldo_em, saldo_instante, buraco_de, buraco_ate, criado_por)
              values (${tenantId}, ${unidadeId}, ${conta.id}, ${arquivoHash}, ${extrato.periodoDe}::date, ${extrato.periodoAte}::date, ${lancamentos.length}, ${extrato.recusadas},
                      ${gravaSaldo ? extrato.saldoCentavos : null}, ${gravaSaldo ? extrato.saldoEm : null}::date, ${gravaSaldo ? extrato.saldoInstante : null}::timestamptz,
                      ${buraco?.de ?? null}::date, ${buraco?.ate ?? null}::date, ${user.colaboradorId})
              returning id`),
          )[0];

          // Uma instrução só, na ordem da chave (duas importações juntas pegam as travas na mesma ordem). O índice único decide o
          // que entra: quem chegou depois não duplica.
          // O original que chega DEPOIS da correção já gravada entra já fora da conta, ligado à substituta (FIN-R3-08, rodada 5).
          // O original que o PRÓPRIO arquivo corrige entra já corrigido, e a ligação à substituta do arquivo (`porIndice`) se grava logo
          // depois da inserção, pela chave dela (FIN-R3-08, rodada 7).
          const corrigidoAntes = new Map<string, { acao: string; por: string | null; porChave: string | null }>();
          retificar.chegamCorrigidos.forEach((c, i) =>
            corrigidoAntes.set(lancamentos[i].chave, { acao: c.acao, por: c.por, porChave: c.porIndice != null ? (lancamentos[c.porIndice]?.chave ?? null) : null }),
          );
          const ordenados = aInserir
            .map((x) => ({
              chave: x.chave,
              data: x.data,
              instante: x.instante ?? null,
              valor: x.valor,
              descricao: x.descricao,
              hash: x.hash,
              fonte: x.fonte,
              situacao: x.situacao,
              fitid: x.fitidResumo,
              corrige: x.corrige?.de ?? null,
              corrigeAcao: x.corrige?.acao ?? null,
              retAcao: corrigidoAntes.get(x.chave)?.acao ?? null,
              retPor: corrigidoAntes.get(x.chave)?.por ?? null,
            }))
            .sort((a, b) => (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : 0));
          const inseridos = ordenados.length
            ? rows(
                await tx.execute(sql`
                  insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, instante, valor_centavos, descricao, descricao_hash, fonte, situacao, tipo,
                                                fitid_resumo, corrige_resumo, corrige_acao, retificado_em, retificacao, retificado_por)
                  select ${tenantId}::uuid, ${unidadeId}::uuid, ${conta.id}::uuid, ${imp.id}::uuid, x.chave, x.data::date, x.instante::timestamptz, x.valor, x.descricao, x.hash, x.fonte,
                         case when r.tipo = 'nao_e_da_loja' then 'nao_e_da_loja' else x.situacao end,
                         r.tipo, x.fitid, x.corrige, x."corrigeAcao",
                         case when x."retAcao" is not null then clock_timestamp() end, x."retAcao", x."retPor"::uuid
                    from jsonb_to_recordset(${JSON.stringify(ordenados)}::jsonb)
                         as x(chave text, data text, instante text, valor bigint, descricao text, hash text, fonte text, situacao text, fitid text,
                              corrige text, "corrigeAcao" text, "retAcao" text, "retPor" text)
                    left join banco_regra r on r.tenant_id = ${tenantId} and r.descricao_hash = x.hash
                   order by x.chave
                  on conflict (conta_id, chave) do nothing
                  returning id, retificado_em`),
              )
            : [];
          // A ligação do corrigido pelo próprio arquivo à substituta dele (já gravada acima, ou de antes).
          const ligar = [...corrigidoAntes.entries()]
            .filter(([, c]) => !c.por && c.porChave)
            .map(([chave, c]) => ({ chave, por: c.porChave as string }));
          if (ligar.length)
            await tx.execute(sql`
              update banco_lancamento o set retificado_por = s.id
                from jsonb_to_recordset(${JSON.stringify(ligar)}::jsonb) as x(chave text, por text), banco_lancamento s
               where o.conta_id = ${conta.id} and o.chave = x.chave and o.retificado_por is null
                 and s.conta_id = ${conta.id} and s.chave = x.por and s.id <> o.id`);
          // As linhas-MARCA das exclusões do banco: a referência ao FITID excluído fica na conta, já fora dela (`retificado_em`).
          const marcasGravadas = !marcas.length
            ? 0
            : rows(
                await tx.execute(sql`
              insert into banco_lancamento (tenant_id, unidade_id, conta_id, importacao_id, chave, data, instante, valor_centavos, descricao, descricao_hash, fonte, situacao,
                                            fitid_resumo, corrige_resumo, corrige_acao, retificado_em, retificacao)
              select ${tenantId}::uuid, ${unidadeId}::uuid, ${conta.id}::uuid, ${imp.id}::uuid, x.chave, x.data::date, x.instante::timestamptz, x.valor, x.descricao, x.hash, x.fonte, x.situacao,
                     x.fitid, x.corrige, 'DELETE', clock_timestamp(), 'DELETE'
                from jsonb_to_recordset(${JSON.stringify(marcas.map((m) => ({ chave: m.chave, data: m.data, instante: m.instante ?? null, valor: m.valor, descricao: m.descricao, hash: m.hash, fonte: m.fonte, situacao: m.situacao, fitid: m.fitidResumo, corrige: m.corrige?.de ?? null })))}::jsonb)
                     as x(chave text, data text, instante text, valor bigint, descricao text, hash text, fonte text, situacao text, fitid text, corrige text)
               order by x.chave
              on conflict (conta_id, chave) do nothing
              returning id`),
              ).length;
          const chegaramCorrigidos = inseridos.filter((x: any) => x.retificado_em).length;

          // A retificação: a linha original sai da conta UMA vez (a gravação condicional), com a ligação ao lançamento que a
          // substituiu (REPLACE) e o instante — a linha fica, é o histórico (FIN-R3-08).
          const retificados: { original: string; acao: string; novo: string | null }[] = [];
          for (const a of retificar.aplicar) {
            const chaveDaNova = a.correcao.indice != null ? lancamentos[a.correcao.indice]?.chave : null;
            const novo = chaveDaNova
              ? ((rows(await tx.execute(sql`select id from banco_lancamento where conta_id = ${conta.id} and chave = ${chaveDaNova}`))[0]?.id as string | undefined) ?? null)
              : null;
            const feita = rows(
              await tx.execute(sql`
                update banco_lancamento
                   set retificado_em = clock_timestamp(), retificacao = ${a.correcao.acao}, retificado_por = ${novo}::uuid
                 where id = ${a.original}::uuid and retificado_em is null and id is distinct from ${novo}::uuid
                returning id`),
            )[0];
            if (feita) retificados.push({ original: a.original, acao: a.correcao.acao, novo });
          }

          if (!inseridos.length && !retificados.length && !marcasGravadas && !saldo.novo) {
            // Nada de novo (nem o saldo — FIN-R7-01): a importação não deixa rastro. Volta inteira.
            throw new SemNovidade(lancamentos.length, saldo.conflito);
          }
          await tx.execute(sql`
            update banco_importacao set novos = ${inseridos.length - chegaramCorrigidos}, repetidos = ${lancamentos.length - inseridos.length}
             where id = ${imp.id}`);
          return {
            importacaoId: imp.id as string,
            novos: inseridos.length - chegaramCorrigidos,
            repetidos: lancamentos.length - inseridos.length,
            retificados,
            chegaramCorrigidos,
            exclusoes: marcasGravadas,
            saldo: saldo.novo,
            saldoConflito: saldo.conflito,
          };
        }),
      { aoRepetir: (n) => this.log.warn(`importar extrato: impasse no banco, tentativa ${n}`) },
    ).catch((e) => {
      if (e instanceof SemNovidade)
        return { importacaoId: null, novos: 0, repetidos: e.linhas, retificados: [] as { original: string; acao: string; novo: string | null }[], chegaramCorrigidos: 0, exclusoes: 0, saldo: false, saldoConflito: e.saldoConflito };
      throw e;
    });

    if (r.importacaoId) {
      await this.auditoria.registrar({
        tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'financeiro',
        acao: 'banco_importou_extrato',
        unidadeId,
        entidadeTipo: 'banco_importacao',
        entidadeId: r.importacaoId,
        // As retificações aplicadas: só os ids e a ação (o histórico de quem trocou o quê — sem texto nem valor).
        detalhe: {
          novos: r.novos,
          repetidos: r.repetidos,
          recusados: extrato.recusadas,
          de: extrato.periodoDe,
          ate: extrato.periodoAte,
          incompleto: !!buraco,
          ...(r.retificados.length ? { retificados: r.retificados } : {}),
          ...(r.chegaramCorrigidos ? { chegaramCorrigidos: r.chegaramCorrigidos } : {}),
          // O saldo que conflitou com o já gravado na mesma posição não ficou (FIN-R7-01) — sem o valor.
          ...(r.saldoConflito ? { saldoEmConflito: true } : {}),
        },
      });
    }
    return {
      novos: r.novos,
      repetidos: r.repetidos,
      recusados: extrato.recusadas,
      buraco,
      corrigidos: r.retificados.length + r.chegaramCorrigidos,
      exclusoes: r.exclusoes,
      // O saldo do arquivo ficou gravado (a posição era nova), ou conflitou com o já gravado (FIN-R7-01, rodada 7).
      saldo: r.saldo,
      saldoConflito: r.saldoConflito ? { gravado: r.saldoConflito.gravado, arquivo: extrato.saldoCentavos } : null,
    };
  }

  // ── a lista ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * A lista do Banco e repasses lê o período, as contagens, os totais, as linhas e as contas NUM ESTADO SÓ do banco (FIN-R4-08,
   * auditoria do Financeiro, rodada 4): uma transação de leitura REPEATABLE READ — todas as leituras veem o mesmo instantâneo.
   * Antes eram leituras soltas: a importação confirmada entre o resumo e as linhas mostrava "1 lançamento, R$ 10" ao lado de
   * linhas que somavam R$ 30.
   */
  async listar(tenantId: string, atual: string | null, f: Filtros) {
    return this.db.transaction((tx: any) => this.listarNoInstante(tx, tenantId, atual, f), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  private async listarNoInstante(ex: any, tenantId: string, atual: string | null, f: Filtros) {
    let de = f.de ? (dataValida(f.de) ? f.de : this.recusar('de')) : null;
    let ate = f.ate ? (dataValida(f.ate) ? f.ate : this.recusar('ate')) : null;
    if (de && ate && de > ate) throw new BadRequestException('A data inicial vem depois da final.');
    // `periodo=ultimo`: o mês do último extrato, que é o que a tela abre mostrando.
    if (f.periodo === 'ultimo' && !de && !ate) {
      const m = rows(
        await ex.execute(sql`
          select coalesce(
                   (select max(i.periodo_ate) from banco_importacao i where i.tenant_id = ${tenantId} ${atual ? sql`and i.unidade_id = ${atual}` : sql``}),
                   (select max(l.data) from banco_lancamento l where l.tenant_id = ${tenantId} ${atual ? sql`and l.unidade_id = ${atual}` : sql``})
                 )::text as ate`),
      )[0]?.ate as string | null | undefined;
      if (m) {
        de = `${m.slice(0, 7)}-01`;
        ate = somarDias(`${somarDias(`${m.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
      }
    }
    const situacao = f.situacao ? ((SITUACOES as readonly string[]).includes(f.situacao) ? f.situacao : this.recusar('situacao')) : null;
    const fonte = f.fonte ? (FONTES.includes(f.fonte as Fonte) ? f.fonte : this.recusar('fonte')) : null;
    const limite = Math.min(inteiroOu(f.limite, POR_VEZ) || POR_VEZ, TETO_DA_PAGINA);
    const deslocamento = Math.min(inteiroOu(f.deslocamento, 0), TETO_DO_DESLOCAMENTO);

    // A linha trocada ou excluída por uma retificação do banco (FIN-R3-08) sai da lista, dos totais e das contagens.
    // Os REPASSES DA 99 pela Financial API (R4a, mig 549) entram como linhas "Esperado" até casarem com o crédito do extrato —
    // a 99 informou, o banco ainda não mostrou. O repasse sem loja aparece em qualquer loja da empresa (V4). Casado, some daqui
    // e o crédito do extrato traz o par (`repasse_id`).
    const itens: SQL = sql`(
      select l.id, l.data, l.valor_centavos, l.descricao, l.fonte, l.situacao, l.tipo, l.criado_em,
             r.id as repasse_id, r.saque_em as repasse_saque, r.periodo_de as repasse_de, r.periodo_ate as repasse_ate
        from banco_lancamento l
        left join repasse_99_semana r on r.lancamento_id = l.id
       where l.tenant_id = ${tenantId} ${atual ? sql`and l.unidade_id = ${atual}` : sql``} and l.retificado_em is null
      union all
      select s.id, s.saque_em, s.valor_centavos,
             case when s.periodo_de is not null and s.periodo_ate is not null
                  then 'Repasse da 99 · vendas de ' || to_char(s.periodo_de, 'DD/MM') || ' a ' || to_char(s.periodo_ate, 'DD/MM')
                  else 'Repasse da 99' end,
             '99', 'esperado', 'venda_99', s.lido_em, s.id, s.saque_em, s.periodo_de, s.periodo_ate
        from repasse_99_semana s
       where s.tenant_id = ${tenantId} ${atual ? sql`and (s.unidade_id = ${atual} or s.unidade_id is null)` : sql``}
         and s.valor_centavos > 0 and s.saque_em is not null
         and not exists (select 1 from banco_lancamento x
                          where x.id = s.lancamento_id and x.retificado_em is null and x.situacao = 'casado')
    )`;
    const escopo: SQL = sql`true`;
    const condicoes: SQL[] = [escopo];
    if (de) condicoes.push(sql`l.data >= ${de}::date`);
    if (ate) condicoes.push(sql`l.data <= ${ate}::date`);
    if (fonte) condicoes.push(sql`l.fonte = ${fonte}`);
    const busca = normalizarTexto(String(f.busca ?? '')).slice(0, 80);
    if (busca) {
      const curinga = `%${busca.replace(/[\\%_]/g, '\\$&')}%`;
      const tipos = TIPOS.filter((t) => normalizarTexto(t.rotulo).includes(busca)).map((t) => t.chave as string);
      const porTipo = tipos.length ? sql` or l.tipo in (${sql.join(tipos.map((t) => sql`${t}`), sql`, `)})` : sql``;
      condicoes.push(sql`(l.descricao ilike ${curinga}${porTipo})`);
    }
    const base = sql.join(condicoes, sql` and `);
    const comSituacao = situacao ? sql`${base} and l.situacao = ${situacao}` : base;

    const noBanco = sql`l.situacao <> 'esperado'`;
    const naSituacao = situacao ? sql`l.situacao = ${situacao}` : sql`true`;
    const [resumo, linhas, geral, contas, fontes, da99] = await Promise.all([
      ex.execute(sql`
        select count(*)::int as base,
               count(*) filter (where ${naSituacao})::int as filtrados,
               count(*) filter (where l.situacao = 'casado')::int as casado,
               count(*) filter (where l.situacao = 'a_conferir')::int as a_conferir,
               count(*) filter (where l.situacao = 'so_no_banco')::int as so_no_banco,
               count(*) filter (where l.situacao = 'esperado')::int as esperado,
               count(*) filter (where l.situacao = 'nao_e_da_loja')::int as nao_e_da_loja,
               coalesce(sum(l.valor_centavos) filter (where ${naSituacao} and ${noBanco} and l.valor_centavos > 0), 0)::bigint as entrou,
               coalesce(-sum(l.valor_centavos) filter (where ${naSituacao} and ${noBanco} and l.valor_centavos < 0), 0)::bigint as saiu,
               coalesce(sum(l.valor_centavos) filter (where ${naSituacao} and l.situacao = 'esperado'), 0)::bigint as valor_esperado
          from ${itens} l
         where ${base}`),
      ex.execute(sql`
        select l.id, l.data::text as data, l.valor_centavos, l.descricao, l.fonte, l.situacao, l.tipo,
               l.repasse_id, l.repasse_saque::text as repasse_saque, l.repasse_de::text as repasse_de, l.repasse_ate::text as repasse_ate
          from ${itens} l
         where ${comSituacao}
         order by l.data desc, l.criado_em desc, l.id
         limit ${limite} offset ${deslocamento}`),
      ex.execute(sql`select count(*)::int as n from ${itens} l where ${escopo}`),
      ex.execute(sql`
        select c.banco, c.final, c.unidade_id,
               coalesce((select max(i.periodo_ate) from banco_importacao i where i.conta_id = c.id),
                        (select max(x.data) from banco_lancamento x where x.conta_id = c.id))::text as lido_ate,
               (select max(i.criado_em) from banco_importacao i where i.conta_id = c.id) as importado_em
          from banco_conta c
         where c.tenant_id = ${tenantId} ${atual ? sql`and c.unidade_id = ${atual}` : sql``}
         order by c.criado_em`),
      ex.execute(sql`select distinct l.fonte from ${itens} l where ${escopo}`),
      // A leitura automática da 99 (R4a): a integração ativa da loja (ou sem loja) e a situação da leitura dela.
      ex.execute(sql`
        select count(i.id)::int as integracoes,
               max(r.lido_em) as lido_em,
               coalesce(bool_or(r.erro_em is not null and (r.lido_em is null or r.erro_em > r.lido_em)), false) as com_erro
          from integracao i
          left join repasse_99_leitura r on r.integracao_id = i.id
         where i.tenant_id = ${tenantId} and i.canal = '99food' and i.ativo and coalesce(i.merchant_id, '') <> ''
           ${atual ? sql`and (i.unidade_id = ${atual} or i.unidade_id is null)` : sql``}`),
    ]);

    const s = rows(resumo)[0] ?? {};
    const quantas = rows(contas).map((c) => ({
      banco: c.banco as string,
      final: c.final as string,
      unidadeId: c.unidade_id as string,
      lidoAte: (c.lido_ate as string | null) ?? null,
      importadoEm: c.importado_em ? new Date(c.importado_em as string).toISOString() : null,
    }));
    const ultimo = quantas.reduce<string | null>((m, c) => (c.lidoAte && (!m || c.lidoAte > m) ? c.lidoAte : m), null);
    const emDia = !!ultimo && ultimo >= somarDias(hojeISO(), -DIAS_EM_DIA);
    const f99 = rows(da99)[0] ?? {};
    const lido99 = f99.lido_em ? new Date(f99.lido_em as string).toISOString() : null;

    return {
      periodo: { de, ate },
      contas: quantas,
      fontes: {
        banco: { situacao: ultimo ? (emDia ? 'em_dia' : 'antigo') : 'nunca', lidoAte: ultimo },
        // A 99 pela Financial API: sem integração, nunca lida (a primeira leitura vem em até 5 min), com erro (a última tentativa
        // falhou — a volta tenta de novo sozinha; o motivo é da distribuição e não vem para cá), em dia (lida nas últimas 24 h)
        // ou antiga.
        '99': {
          situacao: !Number(f99.integracoes ?? 0)
            ? 'sem_integracao'
            : f99.com_erro
              ? 'erro'
              : !lido99
                ? 'nunca'
                : Date.parse(lido99) >= Date.now() - HORAS_DA_99_EM_DIA * 3_600_000
                  ? 'em_dia'
                  : 'antigo',
          lidoEm: lido99,
        },
        comDado: rows(fontes).map((x) => x.fonte as string).filter((x) => FONTES.includes(x as Fonte)),
      },
      total: Number(rows(geral)[0]?.n ?? 0),
      base: Number(s.base ?? 0),
      filtrados: Number(s.filtrados ?? 0),
      contagem: {
        casado: Number(s.casado ?? 0),
        a_conferir: Number(s.a_conferir ?? 0),
        so_no_banco: Number(s.so_no_banco ?? 0),
        esperado: Number(s.esperado ?? 0),
        nao_e_da_loja: Number(s.nao_e_da_loja ?? 0),
      },
      totais: {
        entrou: Number(s.entrou ?? 0),
        saiu: Number(s.saiu ?? 0),
        diferenca: Number(s.entrou ?? 0) - Number(s.saiu ?? 0),
        esperado: Number(s.valor_esperado ?? 0),
      },
      lista: rows(linhas).map((l) => ({
        id: l.id as string,
        data: l.data as string,
        valor: Number(l.valor_centavos),
        descricao: l.descricao as string,
        fonte: l.fonte as string,
        situacao: l.situacao as Situacao,
        tipo: (l.tipo as string | null) ?? null,
        // O repasse da 99 da linha: o próprio (Esperado) ou o que casou com este crédito (Casado). Nulo nas outras.
        repasse99: l.repasse_id
          ? {
              id: l.repasse_id as string,
              saqueEm: (l.repasse_saque as string | null) ?? null,
              periodoDe: (l.repasse_de as string | null) ?? null,
              periodoAte: (l.repasse_ate as string | null) ?? null,
            }
          : null,
      })),
      tipos: TIPOS,
    };
  }

  // ── o repasse da 99 (R4a, mig 549) ──────────────────────────────────────────────────────────────────────────────────

  /**
   * O que a 99 informou de um repasse semanal: o valor, o dia do depósito, o período de vendas e as partes — a soma, linha a
   * linha, do que a fatura de cada pedido dos dias que ele paga informou. O Regem não calcula comissão nem taxa; a diferença
   * entre as partes e o repasse aparece como "Outros ajustes". Só da loja em uso (ou sem loja, V4).
   */
  async repasseDa99(tenantId: string, atual: string | null, id: string) {
    const s = rows(
      await this.db.execute(sql`
        select s.id, s.valor_centavos, s.saque_em::text as saque_em, s.periodo_de::text as periodo_de,
               s.periodo_ate::text as periodo_ate, s.lido_em, s.dias,
               l.data::text as credito_data, l.valor_centavos as credito_valor,
               (l.id is not null and l.situacao = 'casado' and l.retificado_em is null) as casado
          from repasse_99_semana s
          left join banco_lancamento l on l.id = s.lancamento_id
         where s.id = ${id} and s.tenant_id = ${tenantId}
           ${atual ? sql`and (s.unidade_id = ${atual} or s.unidade_id is null)` : sql``}`),
    )[0];
    if (!s) throw new NotFoundException('Repasse da 99 não encontrado.');
    const valor = Number(s.valor_centavos);
    const ids = (Array.isArray(s.dias) ? (s.dias as any[]) : [])
      .map((d) => (typeof d?.id === 'string' ? d.id : ''))
      .filter((d) => d)
      .slice(0, 31);
    const soma = ids.length
      ? (rows(
          await this.db.execute(sql`
            select coalesce(sum(p.refeicao_centavos), 0)::bigint as vendas,
                   coalesce(sum(p.entrega_loja_centavos), 0)::bigint as entrega_cliente,
                   coalesce(sum(p.gorjeta_centavos), 0)::bigint as gorjeta,
                   coalesce(sum(p.promocao_loja_centavos), 0)::bigint as promocao_loja,
                   coalesce(sum(p.promocao_99_centavos), 0)::bigint as promocao_99,
                   coalesce(sum(p.entrega_gratis_loja_centavos), 0)::bigint as entrega_gratis_loja,
                   coalesce(sum(p.entrega_gratis_99_centavos), 0)::bigint as entrega_gratis_99,
                   coalesce(sum(p.comissao_centavos), 0)::bigint as comissao,
                   coalesce(sum(p.logistica_centavos), 0)::bigint as logistica,
                   coalesce(sum(p.taxa_pagamento_centavos), 0)::bigint as taxa_pagamento,
                   coalesce(sum(p.pedido_minimo_centavos), 0)::bigint as pedido_minimo,
                   count(*)::int as linhas,
                   count(distinct p.pedido_99) filter (where p.tipo = 1)::int as pedidos,
                   count(*) filter (where p.tipo in (2, 3, 4))::int as estornos
              from repasse_99_pedido p
             where p.tenant_id = ${tenantId}
               and p.dia_pagamento_id in (${sql.join(ids.map((d) => sql`${d}`), sql`, `)})`),
        )[0] ?? {})
      : {};
    const linhas = Number(soma.linhas ?? 0);
    const somas: Record<string, number> = {};
    for (const p of PARTES_DO_REPASSE) somas[p.chave] = Number(soma[p.chave] ?? 0);
    return {
      id: s.id as string,
      valor,
      saqueEm: (s.saque_em as string | null) ?? null,
      periodoDe: (s.periodo_de as string | null) ?? null,
      periodoAte: (s.periodo_ate as string | null) ?? null,
      situacao: s.casado ? ('casado' as const) : ('esperado' as const),
      credito: s.casado ? { data: s.credito_data as string, valor: Number(s.credito_valor) } : null,
      // Sem as linhas (repasse de mais de 3 meses, que a 99 não informa mais por pedido): só o valor, sem partes.
      partes: linhas ? partesDoRepasse(somas, valor) : [],
      pedidos: Number(soma.pedidos ?? 0),
      estornos: Number(soma.estornos ?? 0),
      lidoEm: s.lido_em ? new Date(s.lido_em as string).toISOString() : null,
    };
  }

  private recusar(campo: string): never {
    throw new BadRequestException(`Filtro inválido: ${campo}.`);
  }

  // ── "Isso é o quê?" ──────────────────────────────────────────────────────────────────────────────────────────────

  async classificar(user: AuthUser, atual: string | null, id: string, dto: { tipo?: string | null; lembrar?: boolean }) {
    const tenantId = user.tenantId;
    if (dto.tipo !== undefined && dto.tipo !== null && !CHAVES_DE_TIPO.includes(dto.tipo)) throw new BadRequestException('Escolha um dos tipos da lista.');
    const lembrar = dto.lembrar === true;

    const r = await this.db.transaction(async (tx: any) => {
      const atualRow = rows(
        await tx.execute(sql`
          select id, unidade_id, fonte, tipo, situacao, descricao_hash
            from banco_lancamento
           where id = ${id} and tenant_id = ${tenantId} ${atual ? sql`and unidade_id = ${atual}` : sql``}
             and retificado_em is null
           for update`),
      )[0];
      // A linha trocada ou excluída por uma retificação do banco (FIN-R3-08) não se classifica mais: ela saiu da conta.
      if (!atualRow) throw new NotFoundException('Lançamento não encontrado.');

      // Ausente mantém (V16). Casado e Esperado (R3/R4) não mudam de situação por aqui.
      const tipo = dto.tipo === undefined ? ((atualRow.tipo as string | null) ?? null) : dto.tipo;
      if (lembrar && !tipo) throw new BadRequestException('Escolha o tipo para lembrar nos próximos.');
      const fixa = atualRow.situacao === 'casado' || atualRow.situacao === 'esperado';
      const situacao: Situacao = fixa ? (atualRow.situacao as Situacao) : situacaoDoTipo(tipo, atualRow.fonte as Fonte);

      const salvo = rows(
        await tx.execute(sql`
          update banco_lancamento
             set tipo = ${tipo}, situacao = ${situacao}, classificado_por = ${user.colaboradorId}, classificado_em = clock_timestamp()
           where id = ${id} and tenant_id = ${tenantId}
           returning id, data::text as data, valor_centavos, descricao, fonte, situacao, tipo`),
      )[0];

      if (lembrar) {
        await tx.execute(sql`
          insert into banco_regra (tenant_id, descricao_hash, tipo, criado_por)
          values (${tenantId}, ${atualRow.descricao_hash}, ${tipo}, ${user.colaboradorId})
          on conflict (tenant_id, descricao_hash) do update set tipo = excluded.tipo, atualizado_em = clock_timestamp()`);
      }
      return { salvo, unidadeId: atualRow.unidade_id as string, antes: (atualRow.tipo as string | null) ?? null };
    });

    await this.auditoria.registrar({
      tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'financeiro',
      acao: 'banco_classificou_lancamento',
      unidadeId: r.unidadeId,
      entidadeTipo: 'banco_lancamento',
      entidadeId: id,
      detalhe: { de: r.antes, para: r.salvo.tipo ?? null, lembrar },
    });

    return {
      id: r.salvo.id as string,
      data: r.salvo.data as string,
      valor: Number(r.salvo.valor_centavos),
      descricao: r.salvo.descricao as string,
      fonte: r.salvo.fonte as string,
      situacao: r.salvo.situacao as Situacao,
      tipo: (r.salvo.tipo as string | null) ?? null,
      lembrado: lembrar,
    };
  }
}

/** O arquivo não trouxe nada novo: desfaz a transação inteira, sem deixar a importação registrada. */
class SemNovidade extends Error {
  constructor(readonly linhas: number, readonly saldoConflito: { gravado: number } | null = null) {
    super('sem novidade');
  }
}
