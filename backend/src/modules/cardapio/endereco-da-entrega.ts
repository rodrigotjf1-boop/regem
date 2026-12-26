// O endereço de entrega que o cliente digita no cardápio online: a rua escrita e a casa que dá para achar (26/12/2026 — seis
// pedidos chegaram à loja só com "R" ou "T" no endereço, porque a tela fechava o formulário na primeira letra — ERR-2008).
// A MESMA regra da tela (`frontend/src/components/loja/cardapio/endereco-da-entrega.ts`): o `npm run check:etapas` compara as
// duas. O atendente do WhatsApp já pede a rua e o número (`enderecoConferido`), e a ocorrência da recorrência repete o que a
// loja combinou: nenhum dos dois passa por aqui.

/** O que não é o nome da rua: o tipo ("Rua", "Av.", "Travessa") e a ligação ("da", "dos"). */
const SO_O_TIPO = new Set(
  (
    'r rua av aven avenida tv trav travessa al alameda est estr estrada pc pca praca rod rodovia lgo largo bc beco vl vila vla viela lad ladeira ' +
    'da das de do dos e'
  ).split(' '),
);

const partes = (rua: unknown): string[] =>
  String(rua ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** A rua tem nome? "R", "Rua" e "Av. da" não têm; "Rua G", "Rua 12", "16" e "Penha" têm. */
export function ruaEscrita(rua: unknown): boolean {
  const p = partes(rua);
  if (p.some((x) => !SO_O_TIPO.has(x) && (x.length > 1 || /\d/.test(x)))) return true;
  // Uma letra sozinha só é nome depois do tipo: "Rua G", "R. T", "Rua E".
  return p.length > 1 && p[p.length - 1].length === 1;
}

export type FaltaNoEndereco = { campo: 'rua' | 'numero'; mensagem: string } | null;

/** O que falta para o entregador achar a casa: a rua escrita e o número — ou, na casa sem número, o complemento. */
export function faltaNoEndereco(e: { rua?: unknown; numero?: unknown; referencia?: unknown }): FaltaNoEndereco {
  if (!String(e.rua ?? '').trim()) return { campo: 'rua', mensagem: 'Informe a rua' };
  if (!ruaEscrita(e.rua)) return { campo: 'rua', mensagem: 'Escreva o nome da rua completo' };
  if (!String(e.numero ?? '').trim() && !String(e.referencia ?? '').trim())
    return { campo: 'numero', mensagem: 'Informe o número (sem número, use o complemento)' };
  return null;
}
