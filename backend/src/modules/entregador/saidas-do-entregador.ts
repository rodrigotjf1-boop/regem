// O KM DE CADA SAÍDA, a parte PURA (frente 5 da contratação, CI-11; mig 594): a soma do dia para a gaveta, a espera entre as tentativas
// e os motivos que a tela mostra. Sem import de propósito: a rotina (`km-das-saidas.service.ts`) e a gaveta usam as mesmas funções.

export interface SaidaMedida {
  /** O dia do turno (o da convocação que cobre a saída) ou o dia da loja. */
  data: string;
  id: string;
  saiuEm: string | null;
  voltouEm: string | null;
  paradas: number;
  /** Nulo = ainda sem a medida pelas ruas (nunca estimada pela linha reta). */
  metros: number | null;
  kmCentavos: number | null;
  motivo: string | null;
}

export interface DiaDeSaidas {
  data: string;
  saidas: Omit<SaidaMedida, 'data' | 'kmCentavos'>[];
  metros: number;
  pendentes: number;
  ressarcirCentavos: number | null;
  contaId: string | null;
}

/** O ressarcimento de uma saída, em centavos: os metros pelo valor do km, arredondado uma vez só. */
export function ressarcimentoDaSaida(metros: number, kmCentavos: number): number {
  return Math.round((metros * kmCentavos) / 1000);
}

/**
 * As saídas (já do dia mais novo ao mais antigo, e na ordem da saída dentro do dia) agrupadas por dia. `pendentes` conta toda saída
 * sem a medida, também a que parou de tentar: o total do dia nunca parece inteiro com uma faltando. O valor em reais só sai com
 * "Ver valores em R$" e com o valor por km gravado em TODAS as medidas do dia — a soma de uma parte enganaria.
 */
export function diasDeSaidas(saidas: SaidaMedida[], contas: ReadonlyMap<string, string>, verFin: boolean): DiaDeSaidas[] {
  const porDia = new Map<string, SaidaMedida[]>();
  for (const s of saidas) porDia.set(s.data, [...(porDia.get(s.data) ?? []), s]);
  return [...porDia].map(([data, doDia]) => {
    const medidas = doDia.filter((s) => s.metros !== null);
    const comValor = medidas.length > 0 && medidas.every((s) => s.kmCentavos !== null);
    return {
      data,
      saidas: doDia.map(({ id, saiuEm, voltouEm, paradas, metros, motivo }) => ({ id, saiuEm, voltouEm, paradas, metros, motivo })),
      metros: medidas.reduce((soma, s) => soma + s.metros!, 0),
      pendentes: doDia.length - medidas.length,
      ressarcirCentavos: verFin && comValor ? medidas.reduce((soma, s) => soma + ressarcimentoDaSaida(s.metros!, s.kmCentavos!), 0) : null,
      contaId: contas.get(data) ?? null,
    };
  });
}

// ── A espera entre as tentativas ──

/** Depois da 1ª, da 2ª, da 3ª e da 4ª falha; daí em diante, a última. */
const ESPERA_MIN = [5, 30, 120, 720, 1440] as const;
export const TENTATIVAS_DO_KM = 8;

/** Quantos minutos esperar depois da tentativa nº `tentativas` que falhou; nulo = parou de tentar (o motivo fica na linha). */
export function esperaDoKm(tentativas: number): number | null {
  if (tentativas >= TENTATIVAS_DO_KM) return null;
  return ESPERA_MIN[Math.min(Math.max(tentativas, 1), ESPERA_MIN.length) - 1];
}

// ── Os motivos (a tela mostra como vêm) [proposta] ──

export const SEM_PONTO_DA_LOJA = 'Falta o ponto da loja no mapa (Configurações › Loja).';
export const MAPA_SEM_RESPOSTA = 'O mapa não respondeu.';
export const DISTANCIA_NAO_CONFERE = 'A distância não confere com as entregas: confira os endereços.';
export function semEnderecoNoMapa(paradas: number): string {
  return paradas === 1 ? 'O mapa não achou o endereço de 1 parada.' : `O mapa não achou o endereço de ${paradas} paradas.`;
}

/** O maior percurso que a linha aceita (o CHECK da mig 594): acima disso, algum endereço caiu no lugar errado do mapa. */
export const METROS_NO_MAXIMO = 500_000;

/** A distância em metros da resposta de rota do mapa; nulo quando ela não serve (outro código, sem rota, número que não é distância). */
export function metrosDaRota(resposta: unknown): number | null {
  const r = resposta as { code?: unknown; routes?: { distance?: unknown }[] } | null;
  if (r?.code !== 'Ok' || !Array.isArray(r.routes)) return null;
  const distancia = r.routes[0]?.distance;
  return typeof distancia === 'number' && Number.isFinite(distancia) && distancia >= 0 ? Math.round(distancia) : null;
}
