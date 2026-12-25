// OS AJUSTES DA LEITURA, como a tela mostra e como a porta recebe (LD2; protótipo `mockups/regem-leitor-de-documentos.html`,
// "Ajustes"). Puro, conferido por `npm run check:leitor`. Só o que mudou vai ao servidor (V16): dois presidentes na mesma tela não
// se desfazem.
import type { AjustesDoLeitor, RespostaDosAjustes } from './api-leitor';

type Lista = keyof RespostaDosAjustes['opcoes'];
export type AjustesNaTela = Record<keyof AjustesDoLeitor, string | boolean>;

/** O "Não avisar" da lista: no servidor, é o ajuste sem valor. */
const NAO_AVISAR = 'nao';
const naLista = (v: number | null): string => (v === null ? NAO_AVISAR : String(v));

const ROTULO: Record<Lista, (v: number | null) => string> = {
  precoAcima: (n) => (n ? `Acima de ${n} páginas` : 'Sempre'),
  avisoAluguelMeses: (n) => (n === 18 ? '18, 13 e 12 meses antes do fim' : '13 e 12 meses antes do fim'),
  avisoSeguroDias: (n) => (n === 60 ? '60, 30 e 15 dias antes' : '30 e 15 dias antes'),
  consumoAcima: (n) => (n === null ? 'Não avisar' : `Quando subir mais de ${n}%`),
};

/** As opções de uma lista: as que o servidor aceita, na ordem dele. */
export const opcoesDoAjuste = (campo: Lista, opcoes: RespostaDosAjustes['opcoes']): { v: string; rotulo: string }[] =>
  opcoes[campo].map((v) => ({ v: naLista(v), rotulo: ROTULO[campo](v) }));

export const ajustesNaTela = (a: AjustesDoLeitor): AjustesNaTela => ({
  lerInteiro: a.lerInteiro,
  precoAcima: naLista(a.precoAcima),
  avisoAluguelMeses: naLista(a.avisoAluguelMeses),
  avisoSeguroDias: naLista(a.avisoSeguroDias),
  consumoAcima: naLista(a.consumoAcima),
  gerenteManda: a.gerenteManda,
});

/** O corpo do "Salvar": só as chaves que mudaram, no tipo que a porta espera. */
export function corpoDosAjustes(valores: Record<string, string | number | boolean>, mudaram: readonly string[]): Partial<AjustesDoLeitor> {
  const corpo: Record<string, number | boolean | null> = {};
  for (const chave of mudaram) {
    const v = valores[chave];
    corpo[chave] = typeof v === 'boolean' ? v : v === NAO_AVISAR ? null : Number(v);
  }
  return corpo as Partial<AjustesDoLeitor>;
}
