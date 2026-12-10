import type { Metadata } from 'next';

// O acompanhamento do pedido é de UM cliente (chega pelo link do WhatsApp): fora de qualquer índice de busca. O cliente
// pode mandar o link ao assistente dele (o `meta-externalfetcher` abre a pedido de alguém — `robots.ts`); a situação e a
// previsão estão em texto no topo da página (`role="status"`). PO-5 do `mockups/regem-assistentes-ia-muse.html`.
export const metadata: Metadata = {
  title: 'Acompanhe seu pedido',
  robots: { index: false, follow: false },
};

export default function AcompanharPedidoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
