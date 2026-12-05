import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';

// Quando a nuvem leu uma fonte automática (a 99 pela Financial API, R4a, mig 549). Fica fora de `lib/banco-repasses.ts`, que o
// `check:banco-extrato` transpila sozinho e por isso não importa valor de outro arquivo.

/** "Lido hoje, 06:10" / "Lido em 21/11, 06:10", no fuso da loja (a hora vem do servidor em ISO). Sem leitura ainda: a primeira. */
export function quandoFoiLido(iso: string | null, agora: Date = new Date()): string {
  if (!iso) return 'Primeira leitura em até 5 minutos';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hora = dataHoraNaLoja(d, { hour: '2-digit', minute: '2-digit' });
  return hojeNaLoja(d) === hojeNaLoja(agora) ? `Lido hoje, ${hora}` : `Lido em ${dataHoraNaLoja(d, { day: '2-digit', month: '2-digit' })}, ${hora}`;
}
