// POR ONDE A PESSOA PEDE OS PRÓPRIOS DADOS (fase CD1 de "Dados e câmeras"; mig 624): o que a loja escolheu em Configurações › Dados e câmeras ›
// Ajustes, como o cardápio e a página de vagas mostram. O caminho que a loja não preencheu não aparece: link que não leva a ninguém não ajuda.
import { numeroDoWhatsapp } from './endereco-do-caso';

export interface OndePedir {
  rotulo: string;
  href: string;
}
const RECADO = 'Olá! É um pedido sobre os meus dados.';

export function ondePedirOsDados(whatsapp: unknown, email: unknown): OndePedir[] {
  // O campo de Configurações › Loja é livre, com ou sem o 55 na frente.
  const numero = numeroDoWhatsapp(String(whatsapp ?? ''));
  const zap = /^55\d{10,11}$/.test(numero) ? numero : '';
  const mail = String(email ?? '').trim();
  return [
    ...(zap ? [{ rotulo: 'WhatsApp da loja', href: `https://wa.me/${zap}?text=${encodeURIComponent(RECADO)}` }] : []),
    ...(mail ? [{ rotulo: mail, href: `mailto:${mail}?subject=${encodeURIComponent('Pedido sobre os meus dados')}` }] : []),
  ];
}
