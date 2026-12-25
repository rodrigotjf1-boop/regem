// O NÚMERO QUE O CLIENTE TRAZ e a busca da Retirada (pedido do dono, 24/12/2026: "cliente chega com numeração do pedido e está
// difícil encontrar pela numeração tanto nas comandas e no PDV"). Um pedido de canal pode ter três números:
//   - o do app ou do canal (`displayId`: o "321" do Anota Aí, o do iFood) — o que o CLIENTE recebe. O pedido que nasce no Regem
//     (cardápio digital, telefone, robô do WhatsApp) tem um número só, o do Regem ("nao tem logica ter dois numeros"); o "252" do
//     cardápio, com outro número no Regem, é de antes de 25/12/2026;
//   - a senha da venda (`senha` + `senhaPrefixo`: "D-43") — a do papel no saco, do KDS e da TV;
//   - o nº do Regem (`numero`: 44) — o sequencial do pedido.
// O cartão de PDV · Balcão › Retirada / Encomendas mostra o do cliente em destaque e os outros dois embaixo, pequenos; a busca
// acha o pedido por qualquer um dos três, pelo código de retirada da 99 e pelo nome do cliente. O painel do Delivery mostra o do
// Regem e, ao lado, só o código que é de outro sistema (`codigoExterno`).
//
// Sem importação de propósito: o `check:numero-do-pedido` carrega este arquivo sozinho.

export type PedidoComNumeros = {
  numero?: number | string | null;
  displayId?: string | number | null;
  senha?: number | string | null;
  senhaPrefixo?: string | null;
  codigoRetirada?: string | null;
  clienteNome?: string | null;
  grupoCanal?: string | null;
  canal?: string | null;
};

const texto = (v: unknown): string => (v == null ? '' : String(v).trim());
/** Sem "#", hífen nem espaço, em maiúsculas: "#252" → "252", "d-43" → "D43". */
const compacto = (v: unknown): string => texto(v).toUpperCase().replace(/[\s#-]/g, '');
const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A senha como as outras telas a escrevem ("D-43"; sem a série, só o número — o `rotuloSenha` de `lib/senha.ts`). */
function rotuloDaSenha(senha: unknown, prefixo: unknown): string {
  const s = texto(senha);
  if (!s) return '';
  const p = texto(prefixo);
  return p ? `${p}-${s}` : s;
}

/**
 * A senha é este número? Desde 24/12/2026 a senha do delivery (série D) É o número do pedido (pedido do dono: "nao tem logica ter
 * dois numeros" — `backend/src/modules/delivery/serie-da-senha.ts`). Só na série D ou sem série; o totem (T) é outra série.
 */
function senhaEhONumero(senha: unknown, prefixo: unknown, numero: unknown): boolean {
  const p = texto(prefixo).toUpperCase();
  if (p && p !== 'D') return false;
  const s = texto(senha);
  const n = texto(numero).replace(/^#+/, '');
  return /^\d+$/.test(s) && /^\d+$/.test(n) && Number(s) === Number(n);
}

/** Os canais em que o código do pedido é de OUTRO sistema: as plataformas e o totem, que dá a senha dele (`grupo-do-canal.ts`). */
const CANAIS_DE_FORA: readonly string[] = ['ifood', '99food', 'keeta', 'anotaai', 'cardapio_web', 'rappi', 'totem', 'gogem'];

/**
 * O código do pedido no sistema de onde ele veio, sem o "#" — o "Cód. ext." do painel do Delivery. Vazio = não há código de fora:
 * no pedido que nasce no Regem o código gravado é o próprio número dele, e no canal que não mandou código é o "#46" que o Regem
 * pôs. A plataforma que calha de dar o mesmo número continua com o código dela. É a regra da via impressa e da cozinha
 * (`codigoDoCanal`, `backend/src/common/via-do-pedido.ts`): o `check:numero-do-pedido` compara a resposta das duas.
 */
export function codigoExterno(p: PedidoComNumeros): string {
  const gravado = texto(p.displayId);
  const codigo = gravado.replace(/^#+/, '').trim();
  if (!codigo || codigo !== texto(p.numero).replace(/^#+/, '').trim()) return codigo;
  const canal = texto(p.canal).toLowerCase();
  const nasceNoRegem = !!canal && !CANAIS_DE_FORA.includes(canal) && !canal.includes('totem');
  return nasceNoRegem || gravado.startsWith('#') ? '' : codigo;
}

/** O nº que o cliente traz (o do app ou do canal), sem o "#"; sem ele, o nº do Regem; sem nenhum, vazio. */
export function numeroDoCliente(p: PedidoComNumeros): string {
  const d = texto(p.displayId).replace(/^#+/, '');
  return d || texto(p.numero);
}

/**
 * O que o cartão mostra: o número em destaque (com o rótulo) e os números de apoio, pequenos. No totem o destaque é a senha
 * que o cliente leva impressa (vem no `displayId`), com a letra da série: "T-12" — a senha 12 do balcão é de outra pessoa.
 * Nos outros canais, o nº do app, com a senha da venda e o nº do Regem embaixo — o nº do Regem só quando é outro.
 */
export function numerosDoCartao(p: PedidoComNumeros): { rotulo: 'Senha' | '#'; principal: string; apoio: string[] } {
  if (p.grupoCanal === 'totem') {
    const impressa = texto(p.displayId).replace(/^#+/, '') || texto(p.senha) || texto(p.numero);
    return { rotulo: 'Senha', principal: rotuloDaSenha(impressa, p.senhaPrefixo), apoio: [] };
  }
  const principal = numeroDoCliente(p);
  const apoio: string[] = [];
  const senha = rotuloDaSenha(p.senha, p.senhaPrefixo);
  // Um número só aparece uma vez: a senha que é o próprio número em destaque não repete, e o nº do Regem que é a senha
  // (a senha do delivery é o número do pedido desde 24/12/2026) também não.
  if (senha && !senhaEhONumero(p.senha, p.senhaPrefixo, principal)) apoio.push(`senha ${senha}`);
  const regem = texto(p.numero);
  if (regem && regem !== principal && !senhaEhONumero(p.senha, p.senhaPrefixo, regem)) apoio.push(`nº ${regem}`);
  return { rotulo: '#', principal, apoio };
}

/** O pedido no título de uma janela: "Cancelar pedido #321"; no totem, "Cancelar pedido da senha T-12". */
export function pedidoNoTitulo(p: PedidoComNumeros): string {
  const { rotulo, principal } = numerosDoCartao(p);
  return rotulo === 'Senha' ? `da senha ${principal}` : `#${principal}`;
}

/**
 * A busca da Retirada: o texto do campo casa com o pedido? O campo vazio casa com todos.
 *  - só algarismos ("252", "#252", "43"): o começo do nº do app, do nº do Regem, da senha (de qualquer série) ou do código
 *    de retirada da 99 — a lista vai diminuindo enquanto se digita;
 *  - uma letra e algarismos ("D43", "d-43", "T 12"): a senha DAQUELA série (o nº do app com letra também casa);
 *  - o resto: o nome do cliente (sem diferenciar maiúscula nem acento) ou um trecho do nº do app.
 */
export function pedidoCasaNaBusca(p: PedidoComNumeros, busca: string): boolean {
  const bruto = texto(busca);
  if (!bruto) return true;
  const q = compacto(bruto);
  if (!q) return true;
  const app = compacto(p.displayId);
  const regem = compacto(p.numero);
  const senha = compacto(p.senha);
  const serie = compacto(p.senhaPrefixo);
  const codigo = compacto(p.codigoRetirada);
  if (/^\d+$/.test(q)) {
    return [app, regem, senha, codigo].some((n) => !!n && n.startsWith(q));
  }
  const comSerie = /^([A-Z])(\d+)$/.exec(q);
  if (comSerie) {
    if (!!senha && serie === comSerie[1] && senha.startsWith(comSerie[2])) return true;
    return !!app && app.startsWith(q);
  }
  const nome = semAcento(texto(p.clienteNome));
  const termo = semAcento(bruto);
  return (!!nome && nome.includes(termo)) || (!!app && app.includes(q));
}
