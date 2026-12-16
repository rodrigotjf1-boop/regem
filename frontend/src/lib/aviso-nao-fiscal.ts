// O PAPEL QUE NÃO É A NOTA diz isso ao cliente, em maiúsculas e com destaque (Ato Conjunto RFB/CGIBS nº 12/2026, art. 20,
// em vigor desde 14/12/2026). O mesmo texto do servidor (`AVISO_NAO_FISCAL` em backend/src/modules/delivery/cupom-perfis.ts),
// que imprime o campo `avisoFiscal` sempre em negrito e na linha dele — a prévia do perfil e o cupom pelo navegador seguem.

export const AVISO_NAO_FISCAL = 'NÃO É DOCUMENTO FISCAL';

/** O campo do perfil de cupom que leva o aviso (fixo nos perfis do cliente; negrito e linha própria não se desligam). */
export const ehAvisoNaoFiscal = (key: string | undefined | null): boolean => key === 'avisoFiscal';
