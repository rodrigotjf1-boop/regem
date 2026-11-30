// A leitura de cada produto na tela "Contar" e o aviso depois de salvar — fora do componente para o verificador
// (`npm run check:estoque-telas`) conferir sem navegador. Auditoria do Estoque, rodada 2 (29/11/2026).

/**
 * O intervalo da leitura de um produto (EST-R2-13). Contado marca a marca, a leitura vai da 1ª marca informada à última:
 * `contadoDesde` e `contadoEm`. Antes ia só a hora da última marca, e a venda entre as marcas voltava ao saldo — agora
 * o servidor vê o intervalo e pede a recontagem se algo se moveu nele. Sem marcas, vale a hora do último toque.
 */
export function intervaloDaLeitura(
  marcas: string[],
  digitado: Record<string, string> | undefined,
  marcaEm: Record<string, string> | undefined,
  contadoEm: string | undefined,
): { contadoDesde?: string; contadoEm?: string } {
  if (marcas.length < 2) return { contadoEm };
  const horas = marcas
    .filter((m) => (digitado?.[m] ?? '').trim() !== '' && !!marcaEm?.[m])
    .map((m) => marcaEm![m])
    .sort();
  if (!horas.length) return { contadoEm };
  return { contadoDesde: horas[0], contadoEm: horas[horas.length - 1] };
}

/** O erro do campo "contado" (EST-R3-06): negativo não vale (o servidor recusa); vazio e zero valem. `null` = sem erro. */
export function erroDoContado(valor: string | undefined | null): string | null {
  const s = String(valor ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(',', '.'));
  if (!Number.isFinite(n)) return 'Digite um número.';
  return n < 0 ? 'O contado não pode ser negativo — use 0 se acabou.' : null;
}

export type ItemParaRecontar = { itemId: string; motivo: 'leitura_mais_nova' | 'movimento_entre_marcas' | 'movimento_na_hora' | string };

// O RELÓGIO DA CONTAGEM (EST-R3-07, auditoria do Estoque, rodada 3): a hora de cada leitura vinha do aparelho. Com o relógio 35 s
// atrasado, a contagem feita 15 s depois de uma venda chegava com a hora de ANTES dela e a venda descontava duas vezes. A
// contagem devolve a hora do servidor (`agora`); a tela mede a ida e a volta e corrige o próprio relógio pelo meio delas (a mesma
// conta do KDS, `kds-fila.ts` — aqui sem importar, para o verificador carregar este arquivo sozinho).
export type RelogioDaContagem = { desvio: number; incerteza: number };

/** O desvio (servidor − aparelho) pelo meio da ida e volta; a incerteza é metade dela. `null` = sem a hora do servidor. */
export function relogioDaContagem(agoraDoServidor: unknown, enviadoEm: number, recebidoEm: number): RelogioDaContagem | null {
  const s = typeof agoraDoServidor === 'string' ? Date.parse(agoraDoServidor) : NaN;
  if (!Number.isFinite(s) || !Number.isFinite(enviadoEm) || !Number.isFinite(recebidoEm) || recebidoEm < enviadoEm) return null;
  return { desvio: Math.round(s - (enviadoEm + recebidoEm) / 2), incerteza: Math.round((recebidoEm - enviadoEm) / 2) };
}

/** A hora de uma leitura (ISO) no relógio corrigido pelo servidor. */
export function horaDaLeitura(relogio: RelogioDaContagem | null | undefined, agoraDoAparelho: number = Date.now()): string {
  return new Date(agoraDoAparelho + (relogio?.desvio ?? 0)).toISOString();
}

/**
 * A margem que vai ao servidor: a incerteza da medida mais 2 s (o arredondamento e a digitação); sem medida, nada — o servidor
 * usa a margem larga do relógio que não foi corrigido. Venda ou produção dentro da margem pede recontagem.
 */
export function margemDoRelogio(relogio: RelogioDaContagem | null | undefined): number | undefined {
  if (!relogio) return undefined;
  return Math.min(600_000, Math.max(0, Math.round(relogio.incerteza + 2_000)));
}

/**
 * O aviso depois de salvar (EST-R2-12 e EST-R2-13): o produto que ficou SEM ajuste é dito pelo nome, com o porquê — é a
 * hora em que quem contou ainda pode recontar. Sem nada a recontar, o aviso de sempre (movimento durante a contagem).
 */
export function avisoDaContagem(
  r: { recontar?: ItemParaRecontar[]; itensComMovimento?: number } | null | undefined,
  ajuste: boolean,
  nomeDe: (itemId: string) => string,
): { tipo: 'sucesso' | 'atencao'; texto: string } {
  const recontar = Array.isArray(r?.recontar) ? r!.recontar! : [];
  if (recontar.length) {
    const porque = (m: string) =>
      m === 'leitura_mais_nova'
        ? 'outra contagem mais nova já conferiu este produto'
        : m === 'movimento_na_hora'
          ? 'houve venda ou produção na hora da leitura'
          : 'houve venda ou produção entre as marcas';
    const partes = recontar.map((x) => `${nomeDe(x.itemId)} (${porque(x.motivo)})`);
    return {
      tipo: 'atencao',
      texto: `Contagem salva, mas ${recontar.length === 1 ? 'este produto ficou' : `${recontar.length} produtos ficaram`} sem ajuste — conte de novo: ${partes.join('; ')}.`,
    };
  }
  const moveram = Number(r?.itensComMovimento) || 0;
  if (ajuste && moveram > 0)
    return {
      tipo: 'atencao',
      texto: `Contagem salva, mas ${moveram} item(ns) tiveram venda ou produção durante a contagem. O ajuste desses pode estar errado — confira o saldo.`,
    };
  return { tipo: 'sucesso', texto: ajuste ? 'Contagem salva e estoque ajustado.' : 'Contagem salva.' };
}
