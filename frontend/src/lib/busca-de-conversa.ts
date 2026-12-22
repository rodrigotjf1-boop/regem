// A BUSCA DA CAIXA DE CONVERSAS (Delivery › WhatsApp — 22/12/2026, o dono no primeiro dia de produção da Mister Burguer: "o
// filtro não pega a pesquisa de um contato por número ou nome"). Duas partes:
//   1) o filtro da lista que a tela JÁ TEM (`casaNaLista`) — antes, um nome casava TODAS as conversas: o filtro comparava os
//      algarismos da busca ("" num nome) e todo telefone contém o texto vazio;
//   2) o que vai ao servidor (`buscaParaOServidor`), que procura em TODO o histórico da loja — a lista só traz as conversas
//      das últimas mensagens, e o contato antigo não estava nela.
// As regras são as do servidor (`backend/src/modules/whatsapp/conversa-na-tela.ts`): a mesma troca de acentos, os mesmos
// mínimos e o mesmo máximo — o `check:conversa-whatsapp` compara os dois lados (V74).

/** O texto da busca: o campo aceita até isto (o servidor recusa mais com 400). */
export const BUSCA_MAX = 60;
/** Letras para buscar pelo nome e algarismos para buscar pelo número no servidor. */
export const LETRAS_MIN = 2;
export const DIGITOS_MIN = 3;
/** A espera depois da última tecla antes de perguntar ao servidor. */
export const ESPERA_DA_BUSCA_MS = 350;

/** As letras acentuadas que a busca ignora — as mesmas do servidor, letra por letra. */
export const ACENTOS = 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ';
export const SEM_ACENTOS = 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn';

/** O texto sem os acentos e em minúsculas — a mesma conta do servidor. */
export function semAcento(s: unknown): string {
  let r = '';
  for (const ch of String(s ?? '').normalize('NFC')) {
    const i = ACENTOS.indexOf(ch);
    r += i >= 0 ? SEM_ACENTOS[i] : ch;
  }
  return r.toLowerCase();
}

const temLetra = (t: string) => /\p{L}/u.test(t);

/** O nome procurado como o servidor o entende: sem acento, sem os curingas do `like`, espaços juntados. */
function nomeDaBusca(t: string): string {
  return semAcento(t).replace(/[%_\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * A conversa da lista casa com o que foi digitado? Com letra, pelo NOME (sem acento); sem letra, pelo NÚMERO: os algarismos
 * dentro do telefone ou, com 8 ou mais, os 8 últimos iguais (o 55 e o 9º dígito não atrapalham). Busca vazia = todas.
 */
export function casaNaLista(c: { nome?: unknown; telefone?: unknown }, bruto: string): boolean {
  const t = String(bruto ?? '').trim();
  if (!t) return true;
  if (temLetra(t)) {
    const nome = nomeDaBusca(t);
    return !nome || semAcento(c?.nome).includes(nome);
  }
  const digitos = t.replace(/\D/g, '');
  if (!digitos) return true; // só sinais ("(", "+"): nada a filtrar ainda
  return casaPeloNumero(c?.telefone, digitos);
}

/**
 * Os algarismos de uma busca que é NÚMERO (sem letra, 3 ou mais): "(21) 98765-4321" → "21987654321". Vazio quando a busca
 * tem letra ou é curta — a Central de Atendimento usa para casar o número digitado com parênteses, traço ou espaço.
 */
export function algarismosDaBusca(bruto: string): string {
  const t = String(bruto ?? '').trim();
  if (!t || temLetra(t)) return '';
  const d = t.replace(/\D/g, '');
  return d.length >= DIGITOS_MIN ? d : '';
}

/**
 * A CHAVE do telefone — a mesma conta do servidor (`backend/src/common/telefone-chave.ts`, `chaveTelefone`): sem o 55 (ou o
 * 0055, ou o 0 do DDD) e, no celular que veio sem o 9º dígito, com ele. Dois telefones são o MESMO número quando as chaves são
 * iguais. O `check:conversa-whatsapp` confere as duas regras lado a lado (V74).
 */
export function chaveTelefone(bruto: unknown): string | null {
  let d = String(bruto ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0055')) d = d.slice(4);
  else if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (/^[1-9][0-9][6-9][0-9]{7}$/.test(d)) d = `${d.slice(0, 2)}9${d.slice(2)}`;
  return d || null;
}

/**
 * O MESMO número (com ou sem o 55 e o 9º dígito)? Para escolher a conversa de um cliente (o caso do Atendimento, o
 * `?numero=` da caixa): nunca pelos 8 últimos, que casam outro DDD — abriria (e mandaria mensagem para) outra pessoa.
 */
export function mesmoTelefone(a: unknown, b: unknown): boolean {
  const x = chaveTelefone(a);
  return !!x && x === chaveTelefone(b);
}

/**
 * O telefone casa com os algarismos da busca? Contidos; sem o DDD (8 ou 9 algarismos), os 8 últimos iguais; com o DDD (10
 * ou mais), o mesmo número em qualquer forma (`mesmoTelefone`) — nunca os 8 últimos, que casam outro DDD. A mesma regra do
 * servidor (`casaPelosOitoUltimos` em `conversa-na-tela.ts`).
 */
export function casaPeloNumero(telefone: unknown, digitos: string): boolean {
  const tel = String(telefone ?? '').replace(/\D/g, '');
  if (!digitos || !tel) return false;
  if (tel.includes(digitos)) return true;
  if (digitos.length >= 8 && digitos.length < 10) return tel.slice(-8) === digitos.slice(-8);
  return digitos.length >= 10 && mesmoTelefone(tel, digitos);
}

/**
 * O texto que vai ao servidor, ou `null` quando ainda não dá para buscar no histórico (menos de 2 letras ou de 3 algarismos)
 * — aí a tela filtra só o que já tem. Mais que `BUSCA_MAX` não sai (o campo não deixa digitar).
 */
export function buscaParaOServidor(bruto: string): string | null {
  const t = String(bruto ?? '').trim();
  if (!t || t.length > BUSCA_MAX) return null;
  if (temLetra(t)) return nomeDaBusca(t).replace(/[^\p{L}]/gu, '').length >= LETRAS_MIN ? t : null;
  return t.replace(/\D/g, '').length >= DIGITOS_MIN ? t : null;
}

/**
 * A lista que a tela mostra durante a busca: as conversas que ela já tem e casam, mais as que o servidor achou no histórico,
 * sem repetir (pela chave da conversa), das mais recentes para as mais antigas. A achada pelo servidor que também está na
 * lista RECENTE (`recentes`, a leitura de 8 s) vai na versão de lá: a cópia da busca é de quando a pessoa digitou e não
 * atualiza as não lidas, a prévia, a hora nem a ordem.
 */
export function juntarConversas<T extends { timestamp?: unknown }>(
  daLista: T[],
  doServidor: T[],
  chave: (c: T) => string,
  recentes: T[] = [],
): T[] {
  const atuais = new Map<string, T>();
  for (const c of recentes) atuais.set(chave(c), c);
  const vistas = new Set<string>();
  const todas: T[] = [];
  for (const c of [...daLista, ...doServidor]) {
    const k = chave(c);
    if (vistas.has(k)) continue;
    vistas.add(k);
    todas.push(atuais.get(k) ?? c);
  }
  return todas.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
}
