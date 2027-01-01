import { RESPOSTAS, type Resposta } from './contas-das-fotos';

// O QUE O DMS GRAPH RESPONDE sobre uma foto (contrato 1.10.0, `analisar_arquivo` com `conferir: { pontos }`), conferido campo a campo. Só entra um
// dos três valores para cada ponto, na ordem em que foram mandados, e se há gente na foto. Qualquer texto a mais fica de fora: nada do que a IA
// escreva aparece em tela nenhuma.

export interface Conferencia {
  temGente: boolean;
  respostas: Resposta[];
}

export function lerConferencia(dados: unknown, quantos: number): Conferencia | null {
  const c = (dados as { conferencia?: { temGente?: unknown; pontos?: unknown } } | null)?.conferencia;
  if (!c || typeof c.temGente !== 'boolean' || !Array.isArray(c.pontos) || c.pontos.length !== quantos) return null;
  return c.pontos.every((p): p is Resposta => RESPOSTAS.includes(p)) ? { temGente: c.temGente, respostas: [...c.pontos] } : null;
}

/** O Graph que está no ar sabe conferir pontos? Vem da ferramenta `capacidades`, que só lê e não gasta foto. A versão não se compara como texto. */
export function sabeConferir(capacidades: unknown): boolean {
  const f = (capacidades as { ferramentas?: unknown } | null)?.ferramentas;
  const daqui = Array.isArray(f) ? f.find((x) => x?.nome === 'analisar_arquivo') : null;
  const n = daqui?.limites?.pontosParaConferir;
  return daqui?.pode === true && Number.isSafeInteger(n) && n >= 1;
}

/** As fotos do mês, como o Graph as conta na ferramenta `capacidades`. */
export function franquiaDasCapacidades(capacidades: unknown): { mes: string; usados: number; total: number } | null {
  const f = (capacidades as { franquias?: { leitura?: Record<string, unknown> } } | null)?.franquias?.leitura;
  const inteiro = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  return f && typeof f.mes === 'string' && /^\d{4}-\d{2}$/.test(f.mes) && inteiro(f.usados) && inteiro(f.total) ? { mes: f.mes, usados: f.usados, total: f.total } : null;
}
