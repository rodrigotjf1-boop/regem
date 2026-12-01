import { sql, type SQL } from 'drizzle-orm';
import { montarConteudoEtiqueta, type TemplateEtiqueta } from '../etiqueta-validade/etiqueta-conteudo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Regras pequenas da fila de impressão da NUVEM (auditoria da Impressão, rodada 4, 30/11/2026), fora do serviço grande.

/**
 * Quantas filas do Windows o agente pode anunciar (IMP-R4-04). Eram 100: o PC com 101 filas e a impressora USB na 101ª nunca
 * recebia o trabalho dela. Mil cobre o servidor de impressão de uma rede grande; a consulta usa um parâmetro só (`= any(...)`).
 */
export const MAX_FILAS_DO_WINDOWS = 1000;

/** A lista de filas do Windows que o agente mandou: só textos não vazios, sem repetidos, até o teto. `null` = não veio lista. */
export function listaDeFilasDoWindows(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const vistas = new Set<string>();
  for (const d of v) {
    const nome = d == null ? '' : String(d);
    if (!nome) continue;
    vistas.add(nome);
    if (vistas.size >= MAX_FILAS_DO_WINDOWS) break;
  }
  return [...vistas];
}

/**
 * A VERSÃO do trabalho que a tela mostrou (IMP-R3-01, rodada 4): muda a CADA gravação da linha — o erro novo, a reimpressão, a
 * reserva —, inclusive quando o contador de tentativas volta ao mesmo número (a reimpressão zera e o erro definitivo seguinte
 * conta 1 de novo). É a versão da linha no Postgres (`xmin`) resumida com o id: 16 letras opacas, sem mostrar o contador global
 * do banco. Vale igual na nuvem e no servidor da loja (o worker de lá apaga a reserva no erro — a reserva não serve de identidade).
 */
export const VERSAO_DO_TRABALHO: SQL<string> = sql<string>`left(md5(impressao_job.id::text || ':' || impressao_job.xmin::text), 16)`;

/** A versão que a tela mandou é uma versão possível? (16 letras de 0–f; o resto é ignorado — a tela antiga manda só as tentativas). */
export function versaoVista(v: unknown): string | null {
  return typeof v === 'string' && /^[0-9a-f]{16}$/.test(v) ? v : null;
}

// ===== "Imprimir teste" numa etiquetadora (IMP-R4-11) =====
// O teste mandava sempre o texto de cupom (ESC @ … GS V) e respondia sucesso: a Zebra (ZPL) e a Argox (EPL) não entendem ESC/POS
// — nada de útil saía e o painel dizia "enviado". Agora a impressora DEDICADA a etiquetas recebe uma ETIQUETA de teste, no MESMO
// formato da etiqueta de validade (`montarConteudoEtiqueta` — o cabeçalho `@ETIQUETA:LxA` com o tamanho do modelo da empresa):
// quem imprime (o agente, a estação, o servidor da loja) passa pelo mesmo renderizador da etiqueta comum, que escolhe ZPL, EPL ou
// ESC/POS pela linguagem da impressora.

export type ImpressoraDoTeste = {
  nome: string | null;
  fazEtiqueta?: boolean | null;
  fazCupom?: boolean | null;
  fazProducao?: boolean | null;
  linguagemEtiqueta?: string | null;
};

/** A impressora é dedicada a etiquetas? ZPL/EPL só imprimem etiqueta; a de bobina, quando só faz etiqueta (nem cupom nem produção). */
export function ehDeEtiqueta(imp: ImpressoraDoTeste): boolean {
  const lingua = String(imp.linguagemEtiqueta ?? 'escpos').toLowerCase();
  if (lingua === 'zpl' || lingua === 'epl') return true;
  return !!imp.fazEtiqueta && !imp.fazCupom && !imp.fazProducao;
}

/** O texto da etiqueta de teste — o mesmo montador da etiqueta de validade, com o modelo (tamanho) da empresa. */
export function etiquetaDeTeste(template: TemplateEtiqueta | null | undefined, imp: ImpressoraDoTeste, hoje: string): string {
  return montarConteudoEtiqueta(template ?? null, {
    loja: 'TESTE DE IMPRESSAO',
    descricao: `TESTE REGEM - ${String(imp.nome ?? 'etiquetadora').slice(0, 40)}`,
    unidadeMedida: null,
    tipoUso: 'TESTE',
    fabricacao: hoje,
    validade: hoje,
    codigo: '123456789012',
  });
}
