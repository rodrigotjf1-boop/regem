import { normalizarUnidade } from '../estoque/unidades';

// A CONTAGEM DO ESTOQUE PELA CONVERSA (versão 9, fase O3; o catálogo do protótipo `mockups/regem-mister-v9.html`: "Estoque —
// contagem, com botão"). "Contei: bacon 12 kg, batata 30 caixas" vira a contagem de uma lista de Estoque › Contagem, pelo MESMO
// serviço da tela: abre a execução e salva com o ajuste. Só os itens ditos são contados (e ajustados); os outros da lista ficam
// sem contar. Aqui só a conferência do que a IA mandou; sem banco.

export interface ContadoDito {
  insumo: string;
  quantidade: number;
  medida: string | null;
}
export interface ParametrosDaContagem {
  acao: 'contar_estoque';
  lista: string | null;
  contados: ContadoDito[];
}

export const MAX_CONTADOS = 30;
const MAX_QUANTIDADE = 1_000_000;
const texto = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

export function conferirContagem(en: Record<string, unknown>): { parametros: ParametrosDaContagem; resumo: string } | { erro: string } {
  const entrada = en.contados;
  if (!Array.isArray(entrada) || !entrada.length) return { erro: 'Diga o que foi contado: cada insumo com a quantidade.' };
  if (entrada.length > MAX_CONTADOS) return { erro: `No máximo ${MAX_CONTADOS} itens por vez.` };
  const contados: ContadoDito[] = [];
  const vistos = new Set<string>();
  for (const c of entrada as any[]) {
    const insumo = texto(c?.insumo).slice(0, 80);
    if (insumo.length < 2) return { erro: 'Cada item contado precisa do nome do insumo.' };
    const q = c?.quantidade;
    if (typeof q !== 'number' || !Number.isFinite(q) || q < 0 || q > MAX_QUANTIDADE) return { erro: `"${insumo}": a quantidade contada é um número (0 ou mais).` };
    const medidaDita = texto(c?.medida);
    const medida = medidaDita ? normalizarUnidade(medidaDita) : null;
    if (medidaDita && !medida) return { erro: `"${insumo}": não conheço a medida "${medidaDita}".` };
    const chave = semAcento(insumo);
    if (vistos.has(chave)) return { erro: `"${insumo}" veio duas vezes: diga a quantidade uma vez só.` };
    vistos.add(chave);
    contados.push({ insumo, quantidade: Math.round(q * 1000) / 1000, medida });
  }
  const lista = texto(en.listaDeContagem).slice(0, 80) || null;
  return { parametros: { acao: 'contar_estoque', lista, contados }, resumo: '' };
}

/** "Feijão" · "Feijão" e "Sal" · "Arroz", "Feijão" e "Sal". */
const juntarNomes = (nomes: string[]) => {
  const q = nomes.map((n) => `"${n}"`);
  return q.length <= 1 ? (q[0] ?? '') : `${q.slice(0, -1).join(', ')} e ${q[q.length - 1]}`;
};

// O PRODUTO EXCLUÍDO DO ESTOQUE NA CONTAGEM PELA CONVERSA (H4 da auditoria do Estoque, rodada 2 de 07/12/2026). A exclusão do produto
// não mexe nas listas: o dito que só casava com um produto excluído da lista virava "não está na lista" (falso), e o excluído depois
// da pergunta era pulado calado pelo serviço da contagem — o Mister dizia "2 itens contados" com 1 lançado.

/** A frase da prévia: os ditos que casam com um produto EXCLUÍDO da lista saem antes do "Autorizar", com o nome. */
export function tiradosDaContagem(nomes: string[]): string {
  if (!nomes.length) return '';
  return nomes.length === 1
    ? `${juntarNomes(nomes)} foi excluído do estoque e fica fora desta contagem.`
    : `${juntarNomes(nomes)} foram excluídos do estoque e ficam fora desta contagem.`;
}

/** Tudo o que foi dito casou com produto excluído: não há o que lançar. */
export function soExcluidosNaContagem(nomes: string[], lista: string): string {
  return `${tiradosDaContagem(nomes)} Não sobrou item da lista "${lista}" para lançar: diga a quantidade dos produtos que seguem no estoque.`;
}

/** Depois do "Autorizar": um produto do resumo foi excluído (ou saiu da lista) — nada é lançado e a contagem não fica aberta. */
export function excluidosAntesDeLancar(nomes: string[]): string {
  const sujeito = nomes.length === 1 ? `${juntarNomes(nomes)} saiu` : `${juntarNomes(nomes)} saíram`;
  return `${sujeito} do estoque (ou da lista) depois que eu mostrei o resumo. Nada foi feito: peça a contagem de novo e eu monto o resumo com o que está no estoque agora.`;
}

/** O que vai acontecer, com cada item achado na lista: o contado, o que o sistema tem agora e o ajuste que sai disso. `tirados`: os
 *  ditos que casaram com um produto excluído (H4) — ficam fora, com o nome. */
export function resumoDaContagem(
  lista: string,
  itens: Array<{ nome: string; unidade: string; contado: number; saldo: number }>,
  naLista: number,
  tirados: string[] = [],
): string {
  const linhas = itens.map((i) => {
    const diff = Math.round((i.contado - i.saldo) * 1000) / 1000;
    const ajuste = Math.abs(diff) < 1e-9 ? 'sem ajuste' : `ajuste de ${diff > 0 ? '+' : '−'}${qtd(Math.abs(diff))} ${i.unidade}`;
    return `• ${i.nome}: ${qtd(i.contado)} ${i.unidade} (o sistema tem ${qtd(i.saldo)} ${i.unidade}: ${ajuste})`;
  });
  const fora = naLista - itens.length;
  return (
    `Lançar a contagem "${lista}" em Estoque › Contagem:\n${linhas.join('\n')}\n` +
    (tirados.length ? `${tiradosDaContagem(tirados)} ` : '') +
    `${fora === 1 ? 'O outro item da lista fica sem contar. ' : fora > 1 ? `Os outros ${fora} itens da lista ficam sem contar. ` : ''}O ajuste vale pela diferença para o que o sistema tiver na hora de lançar.`
  );
}
