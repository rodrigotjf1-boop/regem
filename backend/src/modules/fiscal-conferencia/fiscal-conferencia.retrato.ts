// O RETRATO DA EMPRESA PARA O MISTER (fase FR4) — funções puras. A volta dos avisos roda a cada minuto; a conferência, não: ela lê de novo
// às 06:10 e na hora em que alguém cadastra ou muda um produto, uma resposta do contador, um ajuste ou a configuração fiscal. O retrato é
// o que a volta precisa para escrever o aviso: nomes, códigos e a versão que a pessoa vai ver. Nenhum valor em reais entra nele.
import type { CampoFiscal } from '../../common/codigos-fiscais';
import { somarDias } from '../../common/data';
import { agoraEmSaoPaulo } from '../../common/horario-da-data';
import type { Ajustes } from './fiscal-conferencia-ajustes.service';
import type { Contador } from './fiscal-conferencia.comum';
import type { ConferenciaLida, ProdutoConferido } from './fiscal-conferencia.leitura';
import { comoChamar, confirmadosParaCorrigir, doFiltro, listasEsperando, mudancasDoProduto, type MudancaNaTela } from './fiscal-conferencia.telas';

/** A hora da conferência do dia, no fuso da operação. A tela mostra a mesma (`lib/conferencia-fiscal.ts`; o check do front confere). */
export const HORA_DA_CONFERENCIA = '06:10';

/** De que dia é a conferência que vale agora: antes da hora, a de ontem. */
export function diaDaConferencia(agora: Date): string {
  const { dia, hhmm } = agoraEmSaoPaulo(agora);
  return hhmm >= HORA_DA_CONFERENCIA ? dia : somarDias(dia, -1);
}

export type ProdutoNoRetrato = {
  id: string;
  nome: string;
  /** A versão do que o aviso mostra (V141). */
  versao: string;
  campos: CampoFiscal[];
  mudancas: MudancaNaTela[];
  /** Todo código que não confere já tem o proposto: dá para corrigir num toque, com o PIN. */
  pronto: boolean;
};

export type RetratoFiscal = {
  tenantId: string;
  ajustes: Ajustes;
  /** Como a mensagem chama o contador, e se ela chega a ele. */
  contador: { chamado: string | null; temWhatsapp: boolean } | null;
  /** O que faz a nota ser recusada e ainda não foi a ninguém: o que está com o contador, ou que ele confirmou, tem o aviso dele. */
  trava: ProdutoNoRetrato[];
  combina: ProdutoNoRetrato[];
  /** O que o contador confirmou, e o dia em que a última resposta foi marcada. */
  confirmados: { itens: ProdutoNoRetrato[]; marcadaEm: string } | null;
  esperando: { id: string; dia: string; faltam: string[] }[];
};

const noRetrato = (p: ProdutoConferido): ProdutoNoRetrato => {
  const mudancas = mudancasDoProduto(p);
  return { id: p.id, nome: p.nome, versao: p.versao, campos: mudancas.map((m) => m.campo), mudancas, pronto: mudancas.length > 0 && mudancas.every((m) => m.para) };
};

/** Só os produtos à venda, os mesmos filtros da tela. */
export function montarRetrato(tenantId: string, lida: ConferenciaLida, ajustes: Ajustes, contador: Contador | null): RetratoFiscal {
  const aVenda = lida.produtos.filter((p) => p.aVenda);
  const confirmados = confirmadosParaCorrigir(aVenda);
  return {
    tenantId,
    ajustes,
    contador: contador && { chamado: comoChamar(contador.nome), temWhatsapp: !!contador.whatsapp },
    trava: doFiltro(aVenda, 'trava').filter((p) => p.andamento === 'nenhum').map(noRetrato),
    combina: doFiltro(aVenda, 'combina').map(noRetrato),
    confirmados: confirmados.length
      ? { itens: confirmados.map(noRetrato), marcadaEm: confirmados.map((p) => p.ultimo!.dia).sort().at(-1)! }
      : null,
    esperando: listasEsperando(aVenda).map((l) => ({ id: l.id, dia: l.dia, faltam: l.faltam.map((p) => p.nome) })),
  };
}
