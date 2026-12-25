// OS QUATRO CÓDIGOS FISCAIS DO PRODUTO, na forma de comparar — a mesma para a conferência fiscal, que mostra o que está no cadastro,
// e para a gravação (`ProdutoService.corrigirCodigosFiscais`), que confere se ele ainda está assim. Duas contas daqui fariam a
// tela dizer "2106.90.90" e a gravação recusar "21069090" como se o produto tivesse mudado.

export const CHAVES_DOS_CAMPOS = ['ncm', 'cfop', 'csosn', 'cClassTrib'] as const;
export type CampoFiscal = (typeof CHAVES_DOS_CAMPOS)[number];
/** NCM e CFOP só com os números; em branco é nulo. */
export type Codigos = Record<CampoFiscal, string | null>;

const digitos = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '');

/** Os códigos como estão no banco → na forma de comparar. O CSOSN vai cru: a emissão recusa " 500", e a conferência mostra isso. */
export function codigosDoCadastro(p: Codigos): Codigos {
  return {
    ncm: digitos(p.ncm) || null,
    cfop: digitos(p.cfop) || null,
    csosn: p.csosn || null,
    cClassTrib: String(p.cClassTrib ?? '').trim() || null,
  };
}

export const mesmosCodigos = (a: Codigos, b: Codigos) => CHAVES_DOS_CAMPOS.every((c) => a[c] === b[c]);

/** O que muda num produto: o que a tela mostrou e o código novo de cada campo (o que não está aqui fica como está). */
export type CorrecaoFiscal = { id: string; de: Codigos; para: Partial<Record<CampoFiscal, string>> };
