import { telefoneMascarado } from '../vagas/decisao/decisao';

// AS MÁSCARAS da admissão (frente 2 da contratação). O CPF e a chave Pix nunca saem inteiros para a tela da gestão: a
// gaveta mostra só o pedaço que basta para conferir — o mesmo que o app do banco mostra antes de confirmar um Pix (os 6
// dígitos do meio do CPF). Nunca vão a log, auditoria nem texto do WhatsApp (nem mascarados).

/** "***.456.789-**" — os 6 dígitos do meio (como o banco mostra). Sem 11 dígitos: nulo. */
export function cpfMascarado(cpf: string | null | undefined): string | null {
  const d = String(cpf ?? '').replace(/\D/g, '');
  if (d.length !== 11) return null;
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

/** A chave Pix mascarada pelo tipo: celular "(21) 9****-1234"; e-mail "ana***@***.com"; CPF como o CPF; aleatória com os 4 últimos. */
export function pixMascarado(tipo: string | null | undefined, chave: string | null | undefined): string | null {
  const c = String(chave ?? '').trim();
  if (!tipo || !c) return null;
  if (tipo === 'celular') return telefoneMascarado(c.replace(/\D/g, '').replace(/^55(?=\d{11}$)/, ''));
  if (tipo === 'cpf') return cpfMascarado(c);
  if (tipo === 'email') {
    const [usuario, dominio = ''] = c.split('@');
    const fim = dominio.includes('.') ? dominio.slice(dominio.lastIndexOf('.')) : '';
    return `${usuario.slice(0, 3)}***@***${fim}`;
  }
  return `****${c.replace(/[^0-9a-zA-Z]/g, '').slice(-4)}`;
}

/** O primeiro nome (para a mensagem e a página): a primeira palavra do nome, sem espaços. Vazio = nulo. */
export function primeiroNome(nome: string | null | undefined): string | null {
  const p = String(nome ?? '').trim().split(/\s+/)[0];
  return p ? p : null;
}
