import type { Tom } from '@/components/ui/lista';

// FINANCEIRO › BANCO E REPASSES (R1 da versão 8 do Mister; protótipo `mockups/regem-mister-v8.html`, aba "Na loja"): os tipos
// da resposta do servidor e os textos da tela. Dinheiro em CENTAVOS inteiros, do servidor até a tela.

export type SituacaoDoLancamento = 'casado' | 'a_conferir' | 'so_no_banco' | 'esperado' | 'nao_e_da_loja';
export type FonteDoLancamento = 'banco' | 'ifood' | 'ifood_pago' | '99' | 'maquininha';

export interface Lancamento {
  id: string;
  data: string;
  valor: number;
  descricao: string;
  fonte: FonteDoLancamento;
  situacao: SituacaoDoLancamento;
  tipo: string | null;
  /** O repasse da 99 da linha (R4a, mig 549): o próprio, na linha "Esperado"; o que casou, no crédito "Casado". */
  repasse99?: RepasseDa99NaLinha | null;
}

export interface RepasseDa99NaLinha {
  id: string;
  saqueEm: string | null;
  periodoDe: string | null;
  periodoAte: string | null;
}

/** A leitura automática da 99 pela Financial API (R4a). */
export type SituacaoDaFonte99 = 'sem_integracao' | 'nunca' | 'em_dia' | 'antigo' | 'erro';

export interface RespostaDoBanco {
  periodo: { de: string | null; ate: string | null };
  contas: { banco: string; final: string; unidadeId: string; lidoAte: string | null; importadoEm: string | null }[];
  fontes: {
    banco: { situacao: 'em_dia' | 'antigo' | 'nunca'; lidoAte: string | null };
    /** Ausente numa resposta de antes do R4a: trata como sem integração. */
    '99'?: { situacao: SituacaoDaFonte99; lidoEm: string | null };
    comDado: string[];
  };
  total: number;
  base: number;
  filtrados: number;
  contagem: Record<SituacaoDoLancamento, number>;
  totais: { entrou: number; saiu: number; diferenca: number; esperado: number };
  lista: Lancamento[];
  tipos: readonly { chave: string; rotulo: string }[];
}

export type ConferenciaDoArquivo =
  | { caso: 'nao_abre'; motivo: string }
  | { caso: 'outra_conta'; conta: { banco: string; final: string }; contaDaLoja: { banco: string; final: string }; mesmoFinal?: boolean }
  | {
      caso: 'ok' | 'repetido' | 'buraco';
      conta: { banco: string; final: string };
      /** A loja que a prévia conferiu e o vínculo dela (FIN-R9-01, rodada 9): a gravação manda os dois — nunca a loja de outra aba. */
      loja?: { id: string; nome: string };
      vinculo?: string;
      periodo: { de: string | null; ate: string | null };
      total: number;
      jaEstavam: number;
      novos: number;
      recusados: number;
      informativas: number;
      saldoFinal: number | null;
      saldoAnterior: number | null;
      fecha: boolean | null;
      entradasNovas: number;
      saidasNovas: number;
      buraco: { de: string; ate: string } | null;
      jaEntrouEm: string | null;
      novosLista: { data: string; descricao: string; valor: number }[];
      /** A conta que fecha (FIN-R5-07): o saldo anterior, os movimentos até o saldo do arquivo e o efeito da correção do banco. */
      contaDoSaldo?: ContaDoSaldo | null;
      /** O efeito líquido das correções do banco (o que sai da conta), em centavos. */
      retificacao?: number;
      /** As linhas que a correção do banco troca ou exclui, e as que chegam já corrigidas (FIN-R3-08). */
      corrigidos?: number;
      chegamCorrigidos?: number;
      /** As exclusões do banco que ficam registradas mesmo sem o original na conta (FIN-R3-08, rodada 6). */
      exclusoesARegistrar?: number;
      /** O saldo do arquivo fica gravado (a posição dele é nova na conta) — FIN-R7-01, rodada 7. */
      saldoARegistrar?: boolean;
      /** O banco já deu OUTRO saldo para o mesmo momento: o do arquivo não fica (FIN-R7-01). Em centavos. */
      saldoConflito?: { gravado: number; arquivo: number | null } | null;
    };

/**
 * O CONFLITO do saldo (FIN-R7-01, rodada 7): o banco deu dois valores para o mesmo momento — o primeiro continua valendo e o deste
 * arquivo não é gravado.
 */
export function textoDoConflitoDoSaldo(c: { gravado: number; arquivo: number | null }): string {
  return (
    `O banco já informou o saldo de ${brlDeCentavos(c.gravado)} para esse mesmo momento, e este arquivo diz ` +
    `${c.arquivo != null ? brlDeCentavos(c.arquivo) : 'outro valor'}. O saldo deste arquivo não vai ser gravado: o primeiro continua valendo. ` +
    'Confira no banco qual é o certo.'
  );
}

/**
 * As correções do banco que o arquivo traz e que vão ficar gravadas (FIN-R3-08, rodada 6): as trocas e exclusões aplicadas, as que
 * chegam já corrigidas e a EXCLUSÃO cujo original ainda não está na conta — sem ela, a prévia dizia "repetido", a tela só oferecia
 * fechar e o original importado depois ficava valendo.
 */
export function correcoesDoArquivo(c: { corrigidos?: number; chegamCorrigidos?: number; exclusoesARegistrar?: number }): number {
  return (c.corrigidos ?? 0) + (c.chegamCorrigidos ?? 0) + (c.exclusoesARegistrar ?? 0);
}

/** O aviso depois de importar: o que entrou — lançamentos novos, ou só a correção do banco registrada (FIN-R3-08, rodada 6). */
export function avisoDaImportacao(r: { novos: number; corrigidos?: number; exclusoes?: number; saldo?: boolean }): string {
  const correcoes = (r.corrigidos ?? 0) + (r.exclusoes ?? 0);
  if (r.novos) return `Importado: ${r.novos} ${r.novos === 1 ? 'lançamento novo' : 'lançamentos novos'}${correcoes ? ` e ${correcoes === 1 ? 'a correção do banco' : `${correcoes} correções do banco`}` : ''}.`;
  if (correcoes) return correcoes === 1 ? 'Importado: a correção do banco ficou registrada.' : `Importado: ${correcoes} correções do banco ficaram registradas.`;
  // Só o saldo era novo (FIN-R7-01, rodada 7): ele fica para a próxima conferência.
  if (r.saldo) return 'Importado: o saldo do banco ficou registrado para a próxima conferência.';
  return 'Nada novo: esses lançamentos já estavam aqui.';
}

export type ContaDoSaldo = { anterior: number; entradas: number; saidas: number; retificacao: number; final: number };

/**
 * A equação de "a conta fecha" (FIN-R5-07, rodada 5 da auditoria do Financeiro): anterior + entradas − saídas, mais o efeito da
 * correção do banco quando houver — antes a tela omitia esse termo e mostrava "R$ 100,00 +R$ 80,00 +R$ 0,00 = R$ 80,00".
 */
export function contaQueFecha(c: ContaDoSaldo): string {
  return `A conta fecha: ${termosDaConta(c)} = ${brlDeCentavos(c.final)}.`;
}

const termosDaConta = (c: ContaDoSaldo) => {
  const partes = [brlDeCentavos(c.anterior), comSinal(c.entradas), comSinal(-c.saidas)];
  if (c.retificacao) partes.push(`${comSinal(c.retificacao)} (correção do banco)`);
  return partes.join(' ');
};

/**
 * A conta que NÃO fecha (FIN-R6-04, rodada 6): o que a conta dá com TODOS os movimentos entre os dois saldos (até os que já estavam
 * aqui, de um extrato sem saldo) e o que o arquivo diz — antes a frase falava só dos "novos lançamentos".
 */
export function contaQueNaoFecha(c: ContaDoSaldo): string {
  const da = c.anterior + c.entradas - c.saidas + c.retificacao;
  return `O saldo do arquivo não fecha: ${termosDaConta(c)} = ${brlDeCentavos(da)}, e o arquivo diz ${brlDeCentavos(c.final)}. A conta usa todos os lançamentos entre os dois saldos, até os que já estavam aqui. Confira se o extrato está completo.`;
}

export const SITUACOES: { v: SituacaoDoLancamento; rotulo: string; tom: Tom; explica: string }[] = [
  { v: 'casado', rotulo: 'Casado', tom: 'ok', explica: 'O valor do banco bateu, exato e em data próxima, com o que a outra fonte informou.' },
  { v: 'a_conferir', rotulo: 'A conferir', tom: 'aviso', explica: 'Quase bateu, ou falta o arquivo para confirmar. Precisa do seu olho.' },
  { v: 'so_no_banco', rotulo: 'Só no banco', tom: 'neutro', explica: 'Está no extrato e não tem par em nenhuma outra fonte.' },
  { v: 'esperado', rotulo: 'Esperado', tom: 'info', explica: 'A plataforma informou que vem. Ainda não apareceu no banco.' },
  { v: 'nao_e_da_loja', rotulo: 'Não é da loja', tom: 'critico', explica: 'Você marcou. Fica fora das contas da loja.' },
];
export const situacaoDe = (v: SituacaoDoLancamento) => SITUACOES.find((s) => s.v === v) ?? SITUACOES[2];

export const NOME_DA_FONTE: Record<FonteDoLancamento, string> = {
  banco: 'Banco',
  ifood: 'iFood',
  ifood_pago: 'iFood Pago',
  '99': '99',
  maquininha: 'Maquininha',
};

/** A ordem das fontes no filtro (as chaves numéricas de um objeto viriam primeiro). */
export const ORDEM_DAS_FONTES: FonteDoLancamento[] = ['banco', 'ifood', 'ifood_pago', '99', 'maquininha'];

/** O que falta para conferir um lançamento que a descrição liga a outra fonte. */
export const FALTA_PARA_CONFERIR: Partial<Record<FonteDoLancamento, string>> = {
  ifood: 'Falta ligar o iFood para conferir',
  ifood_pago: 'Falta a planilha do iFood Pago para conferir',
  maquininha: 'Falta o arquivo da maquininha para conferir',
};

/**
 * A linha de apoio embaixo da descrição, como no protótipo. O repasse da 99 (R4a): casado, "Bateu com o repasse da 99";
 * esperado, a data que a 99 informou — ou, se o extrato já passou dela, até quando ele não apareceu (`lidoAteDoBanco`).
 */
export function apoioDoLancamento(l: Pick<Lancamento, 'situacao' | 'fonte' | 'repasse99'>, lidoAteDoBanco?: string | null): string {
  if (l.repasse99 && l.situacao === 'casado') return 'Bateu com o repasse que a 99 informou';
  if (l.repasse99 && l.situacao === 'esperado') {
    const dia = l.repasse99.saqueEm;
    if (dia && lidoAteDoBanco && lidoAteDoBanco >= dia) return `Não apareceu no extrato até ${diaCurto(lidoAteDoBanco)}`;
    return dia ? `A 99 informa este depósito para ${diaCurto(dia)}` : 'A 99 informou este repasse';
  }
  if (l.situacao === 'nao_e_da_loja') return 'Você marcou: fica fora das contas da loja';
  if (l.situacao === 'a_conferir') {
    if (l.fonte === '99') return 'Ainda sem repasse da 99 com este valor e data';
    return FALTA_PARA_CONFERIR[l.fonte] ?? '';
  }
  return '';
}

/** As fontes que ainda não estão ligadas: só dizem isso, sem botão (o iFood entra na R3; a 99 já é automática — R4a). */
export const FONTES_NAO_LIGADAS: { id: string; nome: string; como: string }[] = [
  { id: 'ifood', nome: 'iFood', como: 'Automático' },
  { id: 'pago', nome: 'iFood Pago / Anota Aí', como: 'Arquivo do portal' },
  { id: 'maq', nome: 'Maquininha', como: 'Arquivo da operadora' },
];

/** O que a 99 informou de um repasse semanal (GET /banco-repasses/repasses-99/:id). Centavos, com o sinal da 99. */
export interface RepasseDa99 {
  id: string;
  valor: number;
  saqueEm: string | null;
  periodoDe: string | null;
  periodoAte: string | null;
  situacao: 'esperado' | 'casado';
  credito: { data: string; valor: number } | null;
  partes: { chave: string; rotulo: string; valor: number }[];
  pedidos: number;
  estornos: number;
  lidoEm: string | null;
}

// ── dinheiro e datas, sem conta em ponto flutuante ──────────────────────────────────────────────────────────────────

export function brlDeCentavos(c: number): string {
  const a = Math.abs(Math.trunc(c));
  const reais = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${String(a % 100).padStart(2, '0')}`;
}
export const comSinal = (c: number) => `${c < 0 ? '−' : '+'}${brlDeCentavos(c)}`;
export const diaCurto = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '—');
export const diaInteiro = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
export const periodoCurto = (de: string | null | undefined, ate: string | null | undefined) => (de || ate ? `${diaCurto(de)} a ${diaCurto(ate)}` : '—');

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const ultimoDiaDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const dia2 = (n: number) => String(n).padStart(2, '0');

export type OpcaoDePeriodo = { v: string; rotulo: string; de: string | null; ate: string | null };

/**
 * As opções do filtro de período a partir do último extrato: o mês inteiro, os seus três pedaços (como o protótipo), o mês
 * anterior, tudo e "Outro período" (com o seletor de data).
 */
export function opcoesDePeriodo(lidoAte: string | null): OpcaoDePeriodo[] {
  const fim: OpcaoDePeriodo[] = [
    { v: 'tudo', rotulo: 'Todo o extrato', de: null, ate: null },
    { v: 'outro', rotulo: 'Outro período', de: null, ate: null },
  ];
  if (!lidoAte) return fim;
  const ano = Number(lidoAte.slice(0, 4));
  const mes = Number(lidoAte.slice(5, 7));
  const aaaamm = lidoAte.slice(0, 7);
  const ultimo = ultimoDiaDoMes(ano, mes);
  const ateDia = Math.min(Number(lidoAte.slice(8, 10)), ultimo);
  const mm = dia2(mes);
  const pedacos: OpcaoDePeriodo[] = [];
  for (const [a, b] of [[16, ateDia], [9, 15], [1, 8]] as const) {
    if (a > ateDia) continue;
    const f = Math.min(b, ateDia);
    pedacos.push({ v: `d${a}`, rotulo: `De ${dia2(a)} a ${dia2(f)}/${mm}`, de: `${aaaamm}-${dia2(a)}`, ate: `${aaaamm}-${dia2(f)}` });
  }
  const anoAnt = mes === 1 ? ano - 1 : ano;
  const mesAnt = mes === 1 ? 12 : mes - 1;
  const aaaammAnt = `${anoAnt}-${dia2(mesAnt)}`;
  return [
    { v: 'mes', rotulo: `${MESES[mes - 1]} inteiro`, de: `${aaaamm}-01`, ate: `${aaaamm}-${dia2(ultimo)}` },
    ...pedacos,
    { v: 'anterior', rotulo: `${MESES[mesAnt - 1]} inteiro`, de: `${aaaammAnt}-01`, ate: `${aaaammAnt}-${dia2(ultimoDiaDoMes(anoAnt, mesAnt))}` },
    ...fim,
  ];
}
