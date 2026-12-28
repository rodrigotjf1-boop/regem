// UMA LOJA NUM MÊS, lida inteira: a mesma leitura serve à tela, ao fechamento, à planilha e ao Mister, e por isso o que a pessoa viu é o que se
// grava. No mês fechado, o que vale é o retrato; a conta se refaz ao lado só para dizer o que mudou no ponto e nas vendas.
import { sql } from 'drizzle-orm';
import type { CartoesDoMes } from '../../pacote-contador/fontes/ponto';
import type { Recorte } from '../../pacote-contador/fontes/comum';
import { pacoteDisponivel } from '../../pacote-contador/pacote.comum';
import { primeiroDiaDoMes } from '../../pacote-contador/pacote.prazos';
import type { PontoService } from '../../ponto/ponto.service';
import { empresaEContador, linhas, type Executor } from '../prazos-pessoas.comum';
import type { Lojas } from '../prazos-pessoas.leitura';
import { mesDe, type LidoDaLoja, type ParaQuemVai } from './gorjeta-na-tela';
import { lerEquipeDoMes, lerEventos, lerFechados, lerFuncoes, lerNoFisco, lerPartes, lerQuemMudouDeLoja, lerRegras, type DaLojaNoFisco } from './gorjeta.leitura';
import { deFabrica, dividirOMes, oQueMudou, type FuncaoNaGorjeta, type PessoaDoMes } from './mes-da-gorjeta';
import { tetoDaLoja, type Teto } from './regras-da-gorjeta';
import type { TaxaDaLoja } from './taxa-do-mes.leitura';

/** Para quem a planilha vai: o contador do cadastro ou, com o pacote do contador ligado e alguém da folha com o contato conferido, o pacote. */
export async function lerParaQuemVai(ex: Executor, tenantId: string): Promise<ParaQuemVai> {
  const { contador } = await empresaEContador(ex, tenantId);
  if (!pacoteDisponivel()) return { contador, noPacote: false };
  const [l] = linhas(await ex.execute(sql`
    select exists (select 1 from pacote_pessoa p
                    where p.tenant_id = ${tenantId}::uuid and p.removida_em is null and p.confirmado_em is not null and p.cuida in ('folha', 'tudo')) as tem`));
  return { contador, noPacote: l?.tem === true };
}

/** A loja que saiu do cadastro no meio do mês não tem mais regime nem convenção: o teto dela é zero. */
const SEM_CADASTRO: DaLojaNoFisco = { teto: tetoDaLoja({ simples: null, clausula: null, conferida: false }), aliquota: null };
/** No mês fechado, o que fica na loja já foi decidido. */
const JA_DECIDIDO: Teto = { ate: 100, porque: null, onde: null };

export interface LojaNoMes {
  lido: LidoDaLoja;
  /** De quem é cada parte, com a função de agora. */
  pessoas: PessoaDoMes[];
  /** A regra de cada função que entrou na conta. */
  funcoes: ReadonlyMap<string, FuncaoNaGorjeta>;
}

export interface OQueLer {
  /** O recorte só desta loja. */
  r: Recorte;
  loja: { id: string; nome: string; hoje: string };
  taxa: TaxaDaLoja | null;
  lojas: Lojas;
  /** O que a Secullum já trouxe: vem de fora da transação. */
  cartoes: CartoesDoMes;
  ponto: Pick<PontoService, 'espelho'>;
  /** Quem o presidente deixou de fora, por falta do ponto. */
  deFora: ReadonlySet<string>;
  ehPresidente: boolean;
  pessoaVe: boolean;
  agora: Date;
}

export async function lerLojaNoMes(ex: Executor, o: OQueLer): Promise<LojaNoMes> {
  const { r, loja, taxa, lojas } = o;
  const { tenantId, mes } = r;
  const { fechados, reabertos } = await lerFechados(ex, tenantId, mes);
  const f = fechados.get(loja.id) ?? null;
  const regra = (await lerRegras(ex, tenantId)).get(loja.id) ?? null;
  const base = {
    loja, mes, lidoEm: o.agora.toISOString(), regra, taxa, reaberto: reabertos.get(loja.id) ?? null, pessoaVe: o.pessoaVe,
    noFisco: (await lerNoFisco(ex, tenantId, lojas, o.agora)).get(loja.id) ?? SEM_CADASTRO,
    eventos: await lerEventos(ex, tenantId, loja.id, mes, o.ehPresidente), para: await lerParaQuemVai(ex, tenantId),
  };
  const total = taxa?.total ?? 0;

  if (f) {
    const { dentro, fora } = (await lerPartes(ex, tenantId, [f.id])).get(f.id)!;
    const funcoes = new Map(f.funcoes.map((x) => [x.id, { entra: x.entra, pontos: x.pontos }]));
    const { pessoas, semPonto } = await lerEquipeDoMes(ex, r, o.ponto, o.cartoes);
    const agora = dividirOMes({
      mes, regra: f.regra, teto: JA_DECIDIDO, funcoes, pessoas, total, semPonto, deFora: new Set(fora.filter((p) => p.porEscolha).map((p) => p.id)),
    });
    // Quem mudou de loja depois de fechar continua com a parte que teve aqui: não é uma correção do mês.
    const sumiram = dentro.filter((p) => !pessoas.some((x) => x.id === p.id)).map((p) => p.id);
    const emOutra = r.loja ? await lerQuemMudouDeLoja(ex, tenantId, loja.id, sumiram) : new Set<string>();
    const mudou = oQueMudou(mes, { total: f.total, forma: f.regra.forma, dentro: dentro.filter((p) => !emOutra.has(p.id)), fora }, { total, divisao: agora });
    return { lido: { ...base, agora, fechado: { f, dentro, fora, mudou } }, pessoas, funcoes };
  }

  // Sem a regra confirmada o Regem só soma, e o mês em curso ainda muda todo dia.
  if (!regra || total <= 0 || mes >= mesDe(loja.hoje)) return { lido: { ...base, agora: null, fechado: null }, pessoas: [], funcoes: new Map() };
  const funcoes = new Map((await lerFuncoes(ex, tenantId, loja.id, r.loja === null, primeiroDiaDoMes(mes))).map((x) => [x.id, x.dito ?? deFabrica(x.gerencia)]));
  const { pessoas, semPonto } = await lerEquipeDoMes(ex, r, o.ponto, o.cartoes);
  const agora = dividirOMes({ mes, regra, teto: base.noFisco.teto, funcoes, pessoas, total, semPonto, deFora: o.deFora });
  return { lido: { ...base, agora, fechado: null }, pessoas, funcoes };
}
