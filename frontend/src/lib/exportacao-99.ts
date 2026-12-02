// A mensagem do "Exportar catálogo" da 99 (Delivery › Configurações › Integrações › 99Food), a partir da resposta do
// servidor (`Food99Service.exportarCatalogo`): o que foi, o que ficou de fora (INT-R1-16/17) e quantos dos de fora a 99
// CONFIRMOU indisponíveis (INT-R2-10, auditoria de Integrações R2/R3). Antes a frase só mudava quando a chamada da pausa
// falhava inteira (`pausadosNa99` nulo): a 99 confirmando 1 de 4 dava o mesmo texto de 4 de 4, e os 3 sem confirmação
// ficavam sem orientação. Agora cada código pedido vem conciliado (`pausa`) e a frase dá os totais e o que fazer.
// Sem import: o `check:catalogo` transpila este arquivo e confere as frases.

export type RespostaDaExportacao99 = {
  categorias?: number;
  produtos?: number;
  deFora?: { semCodigo?: number; foraDa99?: number; indisponiveis?: number };
  pausadosNa99?: number | null;
  pausa?: { pedidos?: number; confirmados?: string[]; recusados?: string[]; pendentes?: string[] };
};

const quantos = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** A frase da pausa dos que ficaram de fora ("1 de 4 pausados na 99; 3 ficam para a próxima tentativa…"). */
export function fraseDaPausaNa99(r: RespostaDaExportacao99 | null | undefined): string {
  const p = r?.pausa;
  if (!p || typeof p.pedidos !== 'number') {
    // A resposta de antes (sem a conciliação): só a falha inteira tinha frase.
    return r?.pausadosNa99 === null ? 'Não deu para deixar indisponíveis na 99 os que ficaram de fora — exporte de novo.' : '';
  }
  if (p.pedidos <= 0) return '';
  const recusados = quantos(p.recusados);
  const pendentes = quantos(p.pendentes);
  const partes = [`${quantos(p.confirmados)} de ${p.pedidos} pausados na 99`];
  if (recusados) partes.push(`${recusados} a 99 não pausou (confira se o código existe no cardápio de lá)`);
  if (pendentes) partes.push(`${pendentes} ${pendentes === 1 ? 'fica' : 'ficam'} para a próxima tentativa — exporte de novo`);
  return `${partes.join('; ')}.`;
}

/** A mensagem inteira do "Exportar catálogo" da 99. */
export function mensagemDaExportacao99(r: RespostaDaExportacao99 | null | undefined): string {
  const f = r?.deFora ?? {};
  const fora = [
    f.semCodigo ? `${f.semCodigo} sem código PDV` : '',
    f.foraDa99 ? `${f.foraDa99} sem a marca "Está na 99"` : '',
    f.indisponiveis ? `${f.indisponiveis} esgotados ou pausados na 99` : '',
  ].filter(Boolean);
  const produtos = r?.produtos ?? 0;
  // INT-R2-06: nenhum disponível (o último esgotou) — o cardápio não vai, só a pausa dos de fora.
  const inicio =
    produtos > 0
      ? `Cardápio exportado: ${produtos} itens em ${r?.categorias ?? 0} categorias.`
      : 'Nenhum produto disponível para enviar: o cardápio não foi enviado à 99.';
  const pausa = fraseDaPausaNa99(r);
  return inicio + (fora.length ? ` Ficaram de fora: ${fora.join(', ')}.` : '') + (pausa ? ` ${pausa}` : '');
}
