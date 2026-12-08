// QUANDO A LISTA DE CONTAGEM É DEVIDA (DP-02 e DP-03 da conferência da R2 do Estoque, 30/11/2026). Puro: sem banco e sem relógio
// (o `hoje` — a data da operação, `hojeISO()` — entra por parâmetro).
//
// Antes, "para hoje" só valia no PRÓPRIO dia da recorrência e por igualdade do dia: a semanal que perdeu o dia aparecia "Em dia"
// no dia seguinte (e a contada há 3 meses também), a mensal do dia 31 nunca ficava "para hoje" nos meses de 30 dias nem em
// fevereiro, e o "Hora de contar" avisava a lista já concluída no dia. Agora a regra é uma só, para a tela e para o aviso:
//  - `devidaEm`: o ÚLTIMO dia em que a lista venceu, até hoje (o dia do mês limitado ao último dia do mês);
//  - pendente = venceu desde que foi criada e não há contagem CONCLUÍDA desde esse dia;
//  - o dia de uma contagem concluída é o que ela ATENDE (`diaAtendido`: o dia da loja em que abriu), na tela e no aviso (EST-R1-94).

export type RecorrenciaDaLista = {
  ativo?: boolean | null;
  recorrencia?: string | null;
  diaSemana?: number | null;
  diaMes?: number | null;
};

const dia = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const ultimoDiaDoMes = (ano: number, mes0: number) => new Date(Date.UTC(ano, mes0 + 1, 0)).getUTCDate();

/** O último dia (YYYY-MM-DD) em que a lista venceu, até `hoje` inclusive; `null` para a avulsa ou a desligada. */
export function devidaEm(l: RecorrenciaDaLista, hoje: string): string | null {
  if (!l.ativo) return null;
  const h = dia(hoje);
  if (l.recorrencia === 'diaria') return hoje;
  if (l.recorrencia === 'semanal') {
    if (l.diaSemana == null) return null;
    const volta = (h.getUTCDay() - Number(l.diaSemana) + 7) % 7;
    return iso(new Date(h.getTime() - volta * 86_400_000));
  }
  if (l.recorrencia === 'mensal') {
    if (l.diaMes == null) return null;
    const ano = h.getUTCFullYear();
    const mes = h.getUTCMonth();
    const desteMes = Math.min(Number(l.diaMes), ultimoDiaDoMes(ano, mes));
    if (h.getUTCDate() >= desteMes) return iso(new Date(Date.UTC(ano, mes, desteMes)));
    const anterior = new Date(Date.UTC(ano, mes - 1, 1));
    const doAnterior = Math.min(Number(l.diaMes), ultimoDiaDoMes(anterior.getUTCFullYear(), anterior.getUTCMonth()));
    return iso(new Date(Date.UTC(anterior.getUTCFullYear(), anterior.getUTCMonth(), doAnterior)));
  }
  return null;
}

/**
 * O DIA QUE UMA CONTAGEM CONCLUÍDA ATENDE (EST-R1-94 da auditoria do Estoque, rodada 1 de 06/12/2026): a `data` da execução — o dia
 * da LOJA em que ela ABRIU (EST-R6-03). A tela ("Última contagem", "para hoje") e o lembrete "Hora de contar" decidem pelo MESMO dia:
 * antes o lembrete usava o dia da CONCLUSÃO — a diária aberta às 23h50 de 05/12 e concluída às 00h10 de 06/12 aparecia na tela como
 * de 05/12 e "para hoje", e o lembrete das 08h05 de 06/12 calava (06/12 "já contado"). A contagem que vira o dia vale para o dia em
 * que abriu; o dia da conclusão a tela mostra à parte ("concluída em 06/12 · vale para 05/12").
 */
export function diaAtendido(data: string | null | undefined): string | null {
  if (data == null) return null;
  const s = String(data).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** A lista vence HOJE (o dia dela, com o dia 31 caindo no último dia do mês). */
export function venceHoje(l: RecorrenciaDaLista, hoje: string): boolean {
  return devidaEm(l, hoje) === hoje;
}

/**
 * "Para hoje" na tela e no aviso: venceu (hoje ou num dia que passou sem contagem) desde que a lista existe e não há contagem
 * CONCLUÍDA desde esse dia. `ultimaConcluida` e `criadaEm` em YYYY-MM-DD (a data da operação).
 */
export function pendente(l: RecorrenciaDaLista, hoje: string, ultimaConcluida: string | null, criadaEm: string | null): boolean {
  const devida = devidaEm(l, hoje);
  if (!devida) return false;
  if (criadaEm && devida < criadaEm) return false; // ainda não venceu desde que foi criada
  return !ultimaConcluida || ultimaConcluida < devida;
}
