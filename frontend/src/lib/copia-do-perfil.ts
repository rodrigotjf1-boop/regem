/* eslint-disable @typescript-eslint/no-explicit-any */

// A CÓPIA DE UM PERFIL DE CUPOM ("Duplicar" em Impressoras e cupons › Perfis de cupom).
//
// IMP-R6-09 (auditoria da Impressão, rodada 6, 01/12/2026): a cópia levava os campos e os estilos de cada um, mas não o AUMENTO
// do cupom inteiro — duplicar "Produção – balcão" (dois passos maiores, até o dobro) dava uma cópia que reabria com aumento zero
// e imprimia cada linha no tamanho normal. Agora o aumento efetivo da origem (0 a 2, como o servidor guarda —
// `cupom-perfis.ts › aumentoGravado`) vai junto, com os campos e as impressoras. A cópia é NOVA (`_novo`): o servidor a cria
// pelo id (IMP-R6-08).
export function copiaDoPerfil(p: any, id: string) {
  const n = Number(p?.aumento);
  return {
    id,
    nome: `${p.nome} (cópia)`.slice(0, 40),
    descricao: p.descricao,
    grupo: p.grupo,
    custom: true,
    campos: (p.campos ?? []).map((c: any) => ({ ...c, fixo: false })),
    impressoras: p.impressoras,
    ...(p?.aumento !== null && p?.aumento !== undefined && p?.aumento !== '' && Number.isFinite(n) ? { aumento: Math.max(0, Math.min(2, Math.floor(n))) } : {}),
    _novo: true,
  };
}
