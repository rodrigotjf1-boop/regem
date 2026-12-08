// REGRAS PURAS DOS COMANDOS DO PAINEL DO SERVIDOR (Configurações › Servidor local) — auditoria do Edge, PDF 345cb252 (07/12/2026),
// frente J. Sem React nem API, para o `check:servidor-tela` provar cada uma:
//   EDGE-R1-129 — a confirmação da restauração usa o estado de liberação ATUAL e reconfere antes de enviar.
import { situacaoDaRestauracao, type ResultadoDaLeitura } from './servidor-painel';

// ===== EDGE-R1-129: a confirmação da restauração =====
// O diálogo aberto mantinha "Restaurar agora" ATIVO depois que a consulta de 10 s falhou (o botão de fora travava) — e enviava; e
// também com a leitura nova dizendo que já havia uma na fila. Agora o botão do diálogo segue a liberação ATUAL, o diálogo diz o
// motivo do bloqueio, e o clique RELÊ o estado antes de enviar.

/** Por que o diálogo não deixa confirmar agora (null = pode). */
export function motivoDaRestauracaoBloqueada(st: any, naoLido: boolean, enviando = false): string | null {
  const sit = situacaoDaRestauracao(st, naoLido, enviando);
  if (sit.liberada) return null;
  if (naoLido)
    return 'Não deu para ler o estado da restauração agora: sem ele, não dá para saber se uma já está rodando. Feche e tente de novo quando o servidor responder.';
  if (enviando) return 'Conferindo o estado da restauração antes de pedir…';
  if (st?.restaurando === true) return 'Uma restauração está rodando agora — acompanhe o andamento no cartão.';
  if (st?.solicitado === true) return 'Já há uma restauração na fila: ela começa no próximo ciclo de sync. Não precisa pedir de novo.';
  return 'Ainda conferindo o estado da restauração. Aguarde um instante.';
}

/** O clique de confirmar só envia com a leitura FEITA AGORA dizendo "livre" (a falha ou a fila param o envio). */
export function podeEnviarRestauracao(releitura: ResultadoDaLeitura<any>): boolean {
  return releitura.tipo === 'lida' && situacaoDaRestauracao(releitura.valor, false).liberada;
}
