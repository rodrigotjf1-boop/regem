import type { Metadata } from 'next';
import { cache } from 'react';
import { baseDaApi } from '@/lib/origem-api';
import {
  dadosSchemaOrg,
  descricaoDoCardapio,
  imagemDoCardapio,
  jsonLdSeguro,
  lidoPelosAssistentes,
  linkDoCardapio,
  tituloDoCardapio,
  tokenDoCardapioValido,
  type CardapioPublico,
} from '@/lib/cardapio-para-assistentes';
import { ContarChegada } from '@/components/loja/contar-chegada';

// O cabeçalho do cardápio público montado no SERVIDOR (fase P1 do `mockups/regem-assistentes-ia-muse.html`, PO-1): o título
// com o nome e a cidade da loja, a descrição, a imagem da prévia do link e os dados schema.org. A página (`page.tsx`) continua
// a mesma, montada no navegador — o que é de cada visitante (conta, cupons, carrinho) nunca passa por aqui.
//
// A leitura é a do cardápio público que a página já faz (`GET /publico/cardapio/:token`), guardada por 60 s e com prazo
// TOTAL de 2,5 s: sem resposta, a página sai com o título padrão e abre igual. No servidor da loja não lê nada (a página de
// lá não é a que se compartilha, e a loja pode estar sem a nuvem).
const PRAZO_MS = 2500;

const lerCardapio = cache(async (token: string): Promise<CardapioPublico | null> => {
  if (process.env.NEXT_PUBLIC_EDGE === '1' || !tokenDoCardapioValido(token)) return null;
  const url = `${baseDaApi({ apiUrl: process.env.NEXT_PUBLIC_API_URL }, null)}/publico/cardapio/${encodeURIComponent(token)}`;
  try {
    const r = await fetch(url, { next: { revalidate: 60 }, signal: AbortSignal.timeout(PRAZO_MS) });
    if (!r.ok) {
      // 404 = link de loja que não existe (ou desligada): é o normal de quem tenta endereços; o resto vai ao log.
      if (r.status !== 404) console.warn(`[cardapio-cabecalho] a API respondeu ${r.status} ao ler o cardápio público`);
      return null;
    }
    return (await r.json()) as CardapioPublico;
  } catch (e) {
    console.warn('[cardapio-cabecalho] sem o cardápio público para o cabeçalho:', e instanceof Error ? e.name : 'erro');
    return null;
  }
});

// Next 15: os parâmetros da rota chegam como Promise.
type Parametros = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Parametros): Promise<Metadata> {
  const { token } = await params;
  const m = await lerCardapio(token);
  const titulo = m ? tituloDoCardapio(m) : null;
  if (!m || !titulo) return { title: 'Cardápio' };
  const descricao = descricaoDoCardapio(m);
  const imagem = imagemDoCardapio(m);
  const url = linkDoCardapio(token);
  const nome = String(m.loja?.nome ?? '').trim();
  return {
    title: titulo,
    description: descricao,
    // A loja que tirou o cardápio dos assistentes: a página sai dos índices de busca, e quem tem o link continua abrindo.
    ...(lidoPelosAssistentes(m) ? {} : { robots: { index: false, follow: false } }),
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      locale: 'pt_BR',
      url,
      siteName: nome,
      title: titulo,
      description: descricao,
      ...(imagem ? { images: [{ url: imagem, alt: `Logo de ${nome}` }] } : {}),
    },
    twitter: { card: 'summary', title: titulo, description: descricao, ...(imagem ? { images: [imagem] } : {}) },
  };
}

export default async function CardapioPublicoLayout({ children, params }: Parametros & { children: React.ReactNode }) {
  const { token } = await params;
  const m = await lerCardapio(token);
  const dados = m && lidoPelosAssistentes(m) ? dadosSchemaOrg(m, token) : null;
  return (
    <>
      {dados && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdSeguro(dados) }} />}
      <ContarChegada token={token} />
      {children}
    </>
  );
}
