// POR ONDE A PESSOA PEDE OS PRÓPRIOS DADOS (fase CD1 de "Dados e câmeras"; mig 624): o que a loja escolheu em Configurações › Dados e câmeras ›
// Ajustes, como o cardápio e a página de vagas mostram. O caminho que a loja não preencheu não aparece: link que não leva a ninguém não ajuda.

export interface OndePedir {
  rotulo: string;
  href: string;
}
const RECADO = 'Olá! É um pedido sobre os meus dados.';

export function ondePedirOsDados(whatsapp: unknown, email: unknown): OndePedir[] {
  const zap = String(whatsapp ?? '').replace(/\D/g, '');
  const mail = String(email ?? '').trim();
  return [
    ...(zap ? [{ rotulo: 'WhatsApp da loja', href: `https://wa.me/${zap}?text=${encodeURIComponent(RECADO)}` }] : []),
    ...(mail ? [{ rotulo: mail, href: `mailto:${mail}?subject=${encodeURIComponent('Pedido sobre os meus dados')}` }] : []),
  ];
}
