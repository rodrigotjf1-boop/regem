import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import icone from '@/components/pagina-de-links/arte/icone.png';
import previa from '@/components/pagina-de-links/arte/previa.jpg';
import { PaginaMisterBurguer } from '@/components/pagina-de-links/mister-burguer';
import { ContarChegada } from '@/components/loja/contar-chegada';
import { paginaDeLinks } from '@/lib/pagina-de-links';

// A página de links da loja, a que fica na bio do Instagram (ver `lib/pagina-de-links.ts`). Pública, sem login e sem o
// Shell. Abre em `/l/<codigo>` e na raiz do endereço da loja (`DOMINIOS_DE_LINKS`, `next.config.mjs`).
type Parametros = { params: Promise<{ codigo: string }> };

// No servidor da loja ela não existe: quem a abre está no Instagram, na internet.
const lerPagina = async (params: Parametros['params']) =>
  process.env.NEXT_PUBLIC_EDGE === '1' ? null : paginaDeLinks((await params).codigo);

export async function generateMetadata({ params }: Parametros): Promise<Metadata> {
  const p = await lerPagina(params);
  if (!p) return { title: 'Página não encontrada', robots: { index: false } };
  return {
    metadataBase: new URL(p.endereco),
    title: p.titulo,
    description: p.descricao,
    alternates: { canonical: '/' },
    icons: { icon: icone.src, apple: icone.src },
    openGraph: {
      type: 'website',
      locale: 'pt_BR',
      url: '/',
      siteName: p.nome,
      title: p.titulo,
      description: p.descricao,
      images: [{ url: previa.src, width: previa.width, height: previa.height, alt: `O hambúrguer da ${p.nome}` }],
    },
    twitter: { card: 'summary_large_image', title: p.titulo, description: p.descricao, images: [previa.src] },
  };
}

export const viewport: Viewport = { themeColor: '#00522a' };

export default async function PaginaDeLinksPage({ params }: Parametros) {
  const p = await lerPagina(params);
  if (!p) notFound();
  await connection(); // o horário é o de agora: nunca o da montagem
  return (
    <>
      <ContarChegada token={p.cardapio} />
      <PaginaMisterBurguer pagina={p} />
    </>
  );
}
