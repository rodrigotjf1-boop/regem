// RITMO DO ENVIO (push) do servidor da loja (ERR-278, 22/10/2026).
//
// O envio sobe um lote por tabela, um de cada vez. Duas situações NÃO são falha de sincronização — o lote fica para o
// próximo ciclo, com o cursor parado:
//  • 429 "Já há um push deste dispositivo em curso": outro envio deste servidor ainda está na nuvem;
//  • o envio passou do tempo: a nuvem provavelmente recebeu e ainda está aplicando o lote.
// Antes, o envio que passava do tempo era REPETIDO na hora e batia na trava do primeiro (429); o ciclo inteiro contava
// como falha, o intervalo esticava até 5 min e a nuvem deixava de ver o servidor como vivo — pedidos de canal levando de
// 2 a 5 minutos para descer (medido em 21/10, depois de uma reinstalação que reenviava o que tinha sido restaurado).
// O lote que passou do tempo volta com a METADE das linhas (até um piso); o que dá certo volta a crescer até o teto.
// Adiado muitas vezes seguidas vira falha (aparece na saúde e na telemetria).
//
// SEM import de propósito: o teste avalia este arquivo como texto (como o achar-servidor.mjs).

/** Ciclos seguidos com o envio adiado até contar como falha (~10 min no ciclo de 1 min). */
export const ADIAMENTOS_ATE_FALHA = 10;
/** O menor lote depois de envios que passaram do tempo. */
export const LOTE_MINIMO = 20;

/** O erro é de tempo esgotado (a requisição saiu e a resposta não veio a tempo)? */
export function ehTempoEsgotado(causa) {
  return /aborted due to timeout|operation was aborted|TimeoutError|operation timed out/i.test(String(causa ?? ''));
}

/** Por que o envio desta tabela fica para o próximo ciclo — ou null, se o erro é outro (falha de verdade). */
export function motivoDoAdiamento(status, causa) {
  if (status === 429) return 'outro envio deste servidor ainda está na nuvem';
  if (ehTempoEsgotado(causa)) return 'o envio passou do tempo';
  return null;
}

/** O lote da próxima tentativa depois de um envio que passou do tempo: a metade, até o piso. */
export function loteDepoisDoTempoEsgotado(atual) {
  return Math.max(LOTE_MINIMO, Math.floor(Number(atual) / 2));
}

/** O lote depois de um envio que deu certo: o dobro, até o teto. */
export function loteDepoisDoSucesso(atual, teto) {
  return Math.min(Number(teto), Math.max(LOTE_MINIMO, Number(atual) * 2));
}

/** Adiado tantas vezes seguidas já é falha? */
export function adiamentoViraFalha(seguidos) {
  return Number(seguidos) >= ADIAMENTOS_ATE_FALHA;
}

// A FALHA DO CICLO NA TELEMETRIA (achados do vigia de código, 10/12/2026). O ciclo que falha já se repete sozinho no
// seguinte; antes, TODA falha ia como erro na hora — o ECONNRESET isolado de uma loja (1.30.18) e o impasse 40P01 do banco
// da loja (3 vezes em 1.30.17) chegavam ao console como erro, sem nada a fazer. Agora a falha PASSAGEIRA vai como aviso, com
// o tipo próprio, até a 3ª seguida; da 3ª em diante (ou qualquer outra falha), erro — a loja que não sincroniza aparece.

/** Ciclos seguidos com falha passageira até a telemetria registrar como erro (~7 min com a espera dobrando a cada falha). */
export const FALHAS_PASSAGEIRAS_ATE_ERRO = 3;

/**
 * Falha que o ciclo seguinte refaz: a rede (conexão caída, recusada, sem nome, tempo esgotado), o impasse ou a
 * serialização do banco da loja (40P01, 40001 — a transação inteira volta e é refeita do começo) e a resposta do GATEWAY
 * no caminho até a nuvem (502, 503, 504 do proxy; 520 a 524 da Cloudflare — a API não respondeu, nada foi gravado por
 * ela; achado do vigia de 10/12/2026: 30 "erros" `push HTTP 502: <!DOCTYPE html>…` num deploy da API). O 500 (a API
 * respondeu com erro), o 401/400 (recusa) e o 525/526 (certificado) seguem erro desde a 1ª.
 */
export function ehFalhaPassageiraDoCiclo(causa) {
  const c = String(causa ?? '');
  if (/\b40P01\b|\b40001\b|deadlock detected|could not serialize access/i.test(c)) return true;
  if (ehTempoEsgotado(c)) return true;
  if (/\bHTTP (?:50[234]|52[0-4])\b/.test(c)) return true;
  return /fetch failed|terminated|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_SOCKET|socket hang up|other side closed/i.test(c);
}

/**
 * Como a falha do ciclo vai à telemetria: a passageira, aviso (`sync_falha_passageira`) até a 3ª seguida; o resto, erro
 * (`sync_erro`). Tipos diferentes de propósito: a nuvem agrupa pelo tipo e não troca o nível de um grupo que já existe.
 */
export function telemetriaDaFalhaDoCiclo(causa, falhasSeguidas) {
  return ehFalhaPassageiraDoCiclo(causa) && Number(falhasSeguidas) < FALHAS_PASSAGEIRAS_ATE_ERRO
    ? { tipo: 'sync_falha_passageira', nivel: 'warn' }
    : { tipo: 'sync_erro', nivel: 'error' };
}
