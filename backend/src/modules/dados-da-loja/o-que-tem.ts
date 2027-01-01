import { SQL, sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { sqlTemOSinal } from '../../common/passou-mal';
import { lerCursosDoSalao } from '../regras-do-salao/o-que-e-dela';
import { lerOQueEDela } from '../saude-trabalho/o-que-e-dela';
import { lerDaCozinha } from '../seguranca-alimentos/o-que-e-dela';
import { lerAulasDela } from '../treino-equipe/o-que-e-dela';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { Pessoa, linhas } from './a-pessoa';
import { condicaoDaLinha } from './apagar-pelo-mapa';
import type { Executor } from './dados.comum';
import { LinhaDoMapa, MAPA, linhasDaParte } from './mapa-dos-dados';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA TEM DESTA PESSOA (CD1): só CONTAGENS, nunca o conteúdo. Conta pelas mesmas linhas do mapa e pela mesma condição que o "apagar"
// executa (`condicaoDaLinha`): a tela e a limpeza não podem discordar (V74). A contagem que a pessoa viu volta no corpo do "apagar": se alguma
// coisa mudou no meio, nada sai, e ela vê a de agora.

export const CHAVES_DA_CONTAGEM = [
  'cadastros', 'enderecos', 'conversas', 'pedidos', 'notas', 'cashback', 'pontos', 'premios', 'avaliacoes', 'casos', 'naoBuscadas', 'decisaoRetirada', 'semPromocao', 'fichas',
  'entrevistas', 'talentos', 'decisoes',
] as const;
/** Quantos de cada. `cashback` em centavos; `conversas`, `semPromocao`, `entrevistas` e `talentos` são 0 ou 1 (a mensagem nova não muda o que sai). */
export type Contagem = Record<(typeof CHAVES_DA_CONTAGEM)[number], number>;

/** Quem trabalha ou trabalhou na loja: o que vai na cópia (nada disto sai a pedido). Os meses vão como "AAAA-MM". */
export interface ContagemDaEquipe {
  contratos: number;
  marcacoes: number;
  pontoDe: string | null;
  pontoAte: string | null;
  /** Meses com recibo. */
  recibos: number;
  fotos: number;
  escalas: number;
  /** As últimas férias, as que estão na Escala e a licença do pai: quantas linhas a cópia mostra. O pedido feito antes da mig 625 não tem esta. */
  ferias?: number;
  /** Comprovantes do pagamento da rescisão: a cópia diz que existem, e não leva o arquivo. */
  comprovantes?: number;
  /** Quem anotou o pedido foi a gerência: a cópia sai sem o salário, sem a proteção e sem o texto do contrato, que traz o salário. */
  semValores?: boolean;
  /** Da saúde e segurança: os dias de exame, os treinos (com o curso da cozinha) e o equipamento entregue. Só quando há (o pedido respondido antes dela não tem). */
  exames?: number;
  treinos?: number;
  entregas?: number;
  /** As nomeações para a prevenção de acidentes. */
  nomeacoes?: number;
  /** Os acidentes de trabalho. Na cópia pedida pela gerência não se conta: ver `semAcidentes`. */
  acidentes?: number;
  /** A cópia sai sem o registro de acidente, e diz isso havendo ou não: quem não vê os acidentes não fica sabendo por ela. */
  semAcidentes?: boolean;
}

export const linhaDo = (tabela: string): LinhaDoMapa => {
  const l = MAPA.find((x) => x.tabela === tabela);
  if (!l) throw new Error(`o mapa dos dados não tem a tabela ${tabela}`);
  return l;
};
/** De onde se lê o que é dela numa tabela do mapa: quem conta, quem apaga e quem faz a cópia usam a mesma condição. `null` = nada dela pode estar ali. */
export const daPessoa = (l: LinhaDoMapa, p: Pessoa, mais?: SQL): SQL | null => {
  const onde = condicaoDaLinha(l, p);
  return onde ? sql`from ${sql.raw(l.tabela)} where ${sql.raw(l.tabela)}.tenant_id = ${p.tenantId}::uuid and ${onde}${mais ? sql` and ${mais}` : sql``}` : null;
};
const quantas = (tabela: string, p: Pessoa, mais?: SQL): SQL => {
  const de = daPessoa(linhaDo(tabela), p, mais);
  return de ? sql`(select count(*)::int ${de})` : sql`0`;
};
const alguma = (lista: readonly LinhaDoMapa[], p: Pessoa, mais?: SQL): SQL => {
  const de = lista.map((l) => daPessoa(l, p, mais)).filter((x): x is SQL => !!x);
  return de.length ? sql`(case when ${sql.join(de.map((x) => sql`exists (select 1 ${x})`), sql` or `)} then 1 else 0 end)` : sql`0`;
};
const soma = (tabela: string, conta: SQL, p: Pessoa, mais?: SQL): SQL => {
  const de = daPessoa(linhaDo(tabela), p, mais);
  return de ? sql`(select coalesce(round(sum(${conta})), 0)::int ${de})` : sql`0`;
};

/** O saldo que ainda vale: a mesma régua do cashback (positivo e dentro da validade). */
export const SALDO_VALE = sql`saldo > 0 and (expira_em is null or expira_em > now())`;
/** Só o que a loja emitiu de verdade: a nota recusada não é documento, e a de teste não vale. */
export const NOTA_EMITIDA = sql`status in ('autorizada', 'cancelada', 'contingencia') and not simulada`;
/** O vale e o prêmio que ainda dá para usar. */
export const VALE_LIVRE = sql`status = 'disponivel'`;
export const premioLivre = (hoje: string): SQL =>
  sql`revogado_em is null and valido_ate >= ${hoje}::date and not exists (select 1 from cupom_uso u where u.cupom_id = clube_direito.cupom_id)`;
/** Aceitou receber aviso de vaga e não voltou atrás. */
export const NO_BANCO_DE_TALENTOS = sql`comunicacao_aceita_em is not null and comunicacao_cancelada_em is null`;

/** A contagem da pessoa achada (`acharAPessoa`, com `comVaga`), numa consulta só. Serve dentro e fora da transação do "apagar". */
export async function contarDaPessoa(ex: Executor, p: Pessoa): Promise<Contagem> {
  const [l] = linhas(
    await ex.execute(sql`
      select ${quantas('cliente_endereco', p)} as enderecos,
             ${alguma(linhasDaParte('conversas').filter((x) => x.destino === 'sai'), p)} as conversas,
             ${quantas('nota_fiscal', p, NOTA_EMITIDA)} as notas,
             ${soma('cashback_saldo', sql`saldo * 100`, p, sql`tipo = 'valor' and ${SALDO_VALE}`)} as cashback,
             ${soma('cashback_saldo', sql`saldo`, p, sql`tipo = 'pontos' and ${SALDO_VALE}`)} + ${soma('fidelidade_cliente', sql`greatest(pontos, 0)`, p)} as pontos,
             ${quantas('cashback_vale', p, VALE_LIVRE)} + ${quantas('fidelidade_resgate', p, VALE_LIVRE)} + ${quantas('clube_direito', p, premioLivre(hojeISO()))} as premios,
             ${quantas('pedido_avaliacao', p)} as avaliacoes,
             ${quantas('atendimento_chamado', p)} as casos,
             ${quantas('retirada_nao_buscada', p)} as nao_buscadas,
             ${quantas('retirada_cliente', p)} as decisao_retirada,
             ${alguma([linhaDo('marketing_optout')], p)} as sem_promocao,
             ${alguma([linhaDo('pre_entrevista')], p)} as entrevistas,
             ${alguma([linhaDo('candidato')], p, NO_BANCO_DE_TALENTOS)} as talentos,
             ${quantas('candidato_decisao', p)} as decisoes`),
  );
  const n = (v: unknown) => Number(v ?? 0);
  return {
    cadastros: p.clientes.length, enderecos: n(l.enderecos), conversas: n(l.conversas), pedidos: p.pedidos.length, notas: n(l.notas), cashback: n(l.cashback), pontos: n(l.pontos),
    premios: n(l.premios), avaliacoes: n(l.avaliacoes), casos: n(l.casos), naoBuscadas: n(l.nao_buscadas), decisaoRetirada: n(l.decisao_retirada),
    semPromocao: n(l.sem_promocao), fichas: p.candidatos.length, entrevistas: n(l.entrevistas), talentos: n(l.talentos), decisoes: n(l.decisoes),
  };
}

/**
 * O caso em que a pessoa disse que passou mal: quantos e quando foi o último. O "apagar" tira o que ela contou, e quem decide precisa saber disso
 * antes. Só os dos últimos 5 anos, o prazo para pedir indenização pelo dano (Código de Defesa do Consumidor, art. 27).
 */
export async function casosDeSaude(ex: Executor, p: Pessoa): Promise<{ quantos: number; ultimo: Date | null }> {
  const de = daPessoa(linhaDo('atendimento_chamado'), p, sql`${sqlTemOSinal(sql`sinais`)} and criado_em > now() - interval '5 years'`);
  const [l] = de ? linhas(await ex.execute(sql`select count(*)::int as quantos, (extract(epoch from max(criado_em)) * 1000)::float8 as ultimo ${de}`)) : [];
  return { quantos: Number(l?.quantos ?? 0), ultimo: l?.ultimo ? new Date(Number(l.ultimo)) : null };
}

export const CONTAGEM_VAZIA: Contagem = Object.fromEntries(CHAVES_DA_CONTAGEM.map((k) => [k, 0])) as Contagem;
export const mesmaContagem = (a: Contagem, b: Partial<Contagem>): boolean => CHAVES_DA_CONTAGEM.every((k) => a[k] === b[k]);

/** O contrato com as duas assinaturas: pelo celular, ou no papel e anexado. */
export const CONTRATO_ASSINADO = sql`situacao in ('assinado', 'anexado')`;

/** As férias que valem são as da Escala; as anotadas e a licença do pai são as dos prazos. A cópia e a contagem leem pela mesma condição (V74). */
export const FERIAS_NA_ESCALA = sql`tipo = 'ferias' and deleted_at is null`;
export const FERIAS_ANOTADAS = sql`(ultimas_ferias is not null or nunca_tirou)`;
export const LICENCA_DO_PAI = sql`coalesce(licenca_certa, licenca_prevista)`;

/** O acidente segue a régua do salário (DP-4): na cópia que a gerência pediu ele não vai, e o papel diz isso sempre, com a saúde e segurança em uso. */
export const calaOAcidente = (comValores: boolean): boolean => !comValores && saudeESegurancaDisponivel();

/** O que a loja tem de quem trabalha ou trabalhou nela. `comValores`: a cópia leva o salário, a proteção e o registro de acidente. */
export async function contarDaEquipe(ex: Executor, tenantId: string, colaboradorId: string, o: { fuso: string | null; comValores: boolean }): Promise<ContagemDaEquipe> {
  const z = fusoValido(o.fuso);
  const dela = sql`tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid`;
  const [l] = linhas(
    await ex.execute(sql`
      select (select count(*)::int from contrato_envelope where ${dela} and ${CONTRATO_ASSINADO}) as contratos,
             m.marcacoes, m.de as ponto_de, m.ate as ponto_ate, m.fotos,
             (select count(distinct to_char(data, 'YYYY-MM'))::int from conta_do_dia where ${dela} and paga_em is not null) as recibos,
             (select count(*)::int from escala_alocacao where ${dela} and deleted_at is null) as escalas,
             (select count(*)::int from dia_especial where ${dela} and ${FERIAS_NA_ESCALA})
               + coalesce((select ${FERIAS_ANOTADAS}::int + (${LICENCA_DO_PAI} is not null)::int from prazo_pessoa_dados where ${dela}), 0) as ferias,
             (select count(*)::int from prazo_pessoa_comprovante where ${dela}) as comprovantes
        from (select count(*)::int as marcacoes, to_char(min(marcado_em at time zone ${z}), 'YYYY-MM') as de, to_char(max(marcado_em at time zone ${z}), 'YYYY-MM') as ate,
                     count(foto_ref)::int as fotos
                from ponto_marcacao where ${dela}) m`),
  );
  // A mesma leitura que escreve a cópia: o que a tela conta é o que vai no papel.
  const saude = await lerOQueEDela(ex, tenantId, colaboradorId, o.fuso, o.comValores);
  const cursos = [...(await lerDaCozinha(ex, tenantId, colaboradorId, o.fuso)).cursos, ...(await lerCursosDoSalao(ex, tenantId, colaboradorId)), ...(await lerAulasDela(ex, tenantId, colaboradorId))];
  const quantos = { exames: saude.exames.length, treinos: saude.treinos.length + cursos.length, entregas: saude.entregas.length, nomeacoes: saude.nomeacoes.length, acidentes: saude.acidentes.length };
  const soSeHa = (chave: keyof typeof quantos) => (quantos[chave] ? { [chave]: quantos[chave] } : {});
  return {
    contratos: Number(l.contratos), marcacoes: Number(l.marcacoes), pontoDe: l.ponto_de, pontoAte: l.ponto_ate, recibos: Number(l.recibos), fotos: Number(l.fotos), escalas: Number(l.escalas),
    ferias: Number(l.ferias), comprovantes: Number(l.comprovantes), semValores: !o.comValores,
    ...soSeHa('exames'), ...soSeHa('treinos'), ...soSeHa('entregas'), ...soSeHa('nomeacoes'), ...soSeHa('acidentes'), ...(calaOAcidente(o.comValores) ? { semAcidentes: true } : {}),
  };
}
