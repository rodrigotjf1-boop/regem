// O UNIFORME DA LOJA na tela dos Ajustes da Contratação (mig 607): o que o servidor guarda × o que os campos mostram. A tela só
// diz o que falta preencher; quem confere de verdade é o servidor (`backend/src/modules/contrato/uniforme.ts`), e a conta do
// desconto também é dele — aqui não se repete.

export type UniformeDaLoja = {
  /** `valorCentavos`: o que a loja paga por uma peça nova. */
  pecas: { nome: string; quantidade: number; valorCentavos: number }[];
  prazoMeses: number;
  /** O que a loja dá a cada turno e não volta; `null` = nada. */
  descartaveis: string | null;
  /** A roupa comum da própria pessoa; `null` = o termo não fala dela. */
  roupaPropria: string | null;
};

/** Uma linha do editor: a quantidade e o valor como os campos guardam ("2", "45.00"). */
export type LinhaDaPeca = { nome: string; quantidade: string; valor: string };

/** Os mesmos do servidor. */
export const PRAZOS_DO_UNIFORME = [3, 4, 6, 8, 10, 12];
export const PRAZO_DE_FABRICA = 6;
export const LIMITE_DE_PECAS = 10;
export const LIMITE_DO_NOME = 40;
export const LIMITE_DO_TEXTO = 120;
export const MAIOR_QUANTIDADE = 20;

export const LINHA_VAZIA: LinhaDaPeca = { nome: '', quantidade: '1', valor: '' };

/** O modelo do botão "Começar com 2 blusas e 1 touca": só falta o valor de cada peça. */
export const MODELO = {
  uniformePecas: JSON.stringify([
    { nome: 'Blusa personalizada', quantidade: '2', valor: '' },
    { nome: 'Touca personalizada', quantidade: '1', valor: '' },
  ] satisfies LinhaDaPeca[]),
  uniformePrazoMeses: String(PRAZO_DE_FABRICA),
  uniformeDescartaveis: 'touca descartável',
  uniformeRoupaPropria: 'calça comprida, de preferência preta, e tênis fechado',
};

/** O que os quatro ajustes do grupo "Uniforme" mostram (o editor guarda as linhas como texto: a tela de ajustes compara texto). */
export function valoresDoUniforme(u: UniformeDaLoja | null | undefined) {
  return {
    uniformePecas: JSON.stringify(
      (u?.pecas ?? []).map((p): LinhaDaPeca => ({ nome: p.nome, quantidade: String(p.quantidade), valor: (p.valorCentavos / 100).toFixed(2) })),
    ),
    uniformePrazoMeses: String(u?.prazoMeses ?? PRAZO_DE_FABRICA),
    uniformeDescartaveis: u?.descartaveis ?? '',
    uniformeRoupaPropria: u?.roupaPropria ?? '',
  };
}

export function linhasDoEditor(texto: unknown): LinhaDaPeca[] {
  try {
    const v = JSON.parse(String(texto ?? '[]'));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** O que falta nas peças, na ordem da tela, ou nada. */
export function faltaNasPecas(linhas: LinhaDaPeca[]): string | undefined {
  for (const [i, l] of linhas.entries()) {
    const nome = l.nome.trim();
    if (nome.length < 2) return `Escreva o nome da peça ${i + 1}, ou retire a linha.`;
    if (!(Number(l.valor) > 0)) return `${nome}: informe quanto a loja paga por uma peça nova.`;
  }
  return undefined;
}

/** O corpo que o servidor espera, a partir dos quatro ajustes; sem peça = `null` (a loja fica sem o termo). */
export function uniformeParaSalvar(valores: Record<string, unknown>): UniformeDaLoja | null {
  const linhas = linhasDoEditor(valores.uniformePecas);
  if (!linhas.length) return null;
  return {
    pecas: linhas.map((l) => ({ nome: l.nome.trim(), quantidade: Number(l.quantidade), valorCentavos: Math.round(Number(l.valor) * 100) })),
    prazoMeses: Number(valores.uniformePrazoMeses),
    descartaveis: String(valores.uniformeDescartaveis ?? '').trim() || null,
    roupaPropria: String(valores.uniformeRoupaPropria ?? '').trim() || null,
  };
}
