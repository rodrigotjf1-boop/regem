// O que a pessoa MUDOU na forma de pagamento (FIN-R3-11 da auditoria do Financeiro, 29/11/2026). A tela mandava a forma
// inteira como estava quando a janela abriu: salvar só a observação numa aba trazia de volta a taxa extra antiga que outra
// aba tinha acabado de mudar. Agora vai só o que difere do que a janela leu (e a versão lida, que o servidor confere).

/* eslint-disable @typescript-eslint/no-explicit-any */

const CAMPOS = ['nome', 'tipo', 'cardapio', 'tiposPedido', 'taxaExtra', 'obs', 'bandeiras'] as const;

const centavos = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};
const lista = (v: unknown) => JSON.stringify([...(Array.isArray(v) ? v : [])].map(String).sort());
const texto = (v: unknown) => String(v ?? '').trim();

function igual(campo: (typeof CAMPOS)[number], a: unknown, b: unknown): boolean {
  if (campo === 'taxaExtra') return centavos(a) === centavos(b);
  if (campo === 'tiposPedido' || campo === 'bandeiras') return lista(a) === lista(b);
  if (campo === 'cardapio') return !!a === !!b;
  return texto(a) === texto(b);
}

/**
 * Só os campos de `editado` que diferem de `original` (a taxa já lida como número, ou `null`). `original` vazio (forma nova)
 * devolve todos os campos preenchidos.
 */
export function mudancasDaForma(original: Record<string, any>, editado: Record<string, any>): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const c of CAMPOS) {
    if (!(c in editado)) continue;
    if (!original?.id || !igual(c, original[c], editado[c])) saida[c] = editado[c];
  }
  return saida;
}
