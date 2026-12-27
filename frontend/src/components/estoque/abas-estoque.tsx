'use client';

import { useEffect, useRef, useState } from 'react';
import { getCategoria, podeVerFinanceiro } from '@/lib/api';
import { lerNotasDisponiveis } from '@/lib/api-notas-compra';
import { veAsCompras } from '@/lib/compras-prontas';
import { useComprasLigadas } from '@/components/compras/use-compras-ligadas';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// A faixa de abas do Estoque. É a mesma em `/operacao` (onde as abas trocam a seção) e em `/fichas`
// (que é a aba "Fichas técnicas" morando em rota própria): quem está nas fichas continua vendo as
// outras abas e volta para qualquer uma com um clique.
export const ABAS_ESTOQUE = [
  { key: 'painel', label: 'Painel' },
  { key: 'produtos', label: 'Produtos' },
  { key: 'fichas', label: 'Fichas técnicas' },
  { key: 'contagem', label: 'Contagem' },
  { key: 'compras', label: 'Pedidos' }, // pedidos de compra (a chave continua `compras`: links e `?aba=`)
  // O preço de cada insumo, nota contra nota e contra o que a Conab publica (compras prontas): só para quem vê valores, só na nuvem
  // e só com a chave ligada (`/compras-prontas/disponivel`).
  { key: 'precos', label: 'Preços' },
  { key: 'recebimento', label: 'Recebimento' },
  // As notas de compra pela SEFAZ (NS-1): só presidente e gerente (a porta recusa os outros; o suporte entra como gerente), só na
  // nuvem e só onde a busca existe (`/notas-compra/disponivel`).
  { key: 'notas', label: 'Notas de compra' },
  { key: 'validades', label: 'Validades' },
  { key: 'etiquetas', label: 'Etiquetas' },
  { key: 'desperdicio', label: 'Desperdício' },
  { key: 'vistorias', label: 'Vistorias' },
] as const;
export type AbaEstoque = (typeof ABAS_ESTOQUE)[number]['key'];
export const ehAbaEstoque = (v: unknown): v is AbaEstoque => ABAS_ESTOQUE.some((a) => a.key === v);

/** Os perfis que veem a aba "Notas de compra" (os mesmos da porta `/notas-compra`). */
export const VEEM_AS_NOTAS = ['presidente', 'gerente', 'suporte'];
export const veAsNotas = (categoria: string | null) => VEEM_AS_NOTAS.includes(categoria ?? '');
/** Quem a porta dos preços deixa ler. A chave de ligar é outra pergunta (`lerComprasDisponiveis`). */
export const veOsPrecos = () => !NO_SERVIDOR_DA_LOJA && veAsCompras(getCategoria()) && podeVerFinanceiro();

export function AbasEstoque({ ativa, aoEscolher }: { ativa: AbaEstoque; aoEscolher: (aba: AbaEstoque) => void }) {
  const faixa = useRef<HTMLDivElement>(null);
  // O perfil vem do token, que só existe no navegador: lido depois de montar (o primeiro desenho é o mesmo do servidor). A aba das
  // notas só aparece depois de o servidor dizer que a busca existe aqui — uma leitura por sessão da tela (`lerNotasDisponiveis`
  // guarda a resposta); enquanto não leu, ou se a leitura falhou, ela não aparece. Quem abre pelo endereço vê o estado vazio.
  const [notas, setNotas] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA || !veAsNotas(getCategoria())) return;
    let viva = true;
    lerNotasDisponiveis().then((d) => {
      if (viva) setNotas(d);
    });
    return () => {
      viva = false;
    };
  }, []);
  // A chave só chega depois de montar: até lá, o primeiro desenho é o do servidor.
  const precos = useComprasLigadas() && veOsPrecos();
  const abas = ABAS_ESTOQUE.filter((a) => (a.key !== 'notas' || notas) && (a.key !== 'precos' || precos));
  // No celular a faixa rola na horizontal: a aba ligada precisa estar à vista. Quem chega por
  // `?aba=` ou pelo atalho de outra aba cairia numa aba que não aparece. Rola só a faixa
  // (`scrollIntoView` rolaria a página junto).
  useEffect(() => {
    const f = faixa.current;
    const ligada = f?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!f || !ligada) return;
    const a = ligada.getBoundingClientRect();
    const b = f.getBoundingClientRect();
    if (a.right > b.right) f.scrollLeft += a.right - b.right + 8;
    else if (a.left < b.left) f.scrollLeft -= b.left - a.left + 8;
  }, [ativa, notas, precos]);

  return (
    // Quebra a linha no computador; na tela estreita desliza para o lado, sem barra de rolagem à mostra.
    <div ref={faixa} className="faixa-abas -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0" role="group" aria-label="Seções do estoque">
      {abas.map((a) => {
        const ligada = a.key === ativa;
        return (
          <button
            key={a.key}
            type="button"
            onClick={() => aoEscolher(a.key)}
            aria-pressed={ligada ? 'true' : 'false'}
            className={`min-h-10 shrink-0 whitespace-nowrap rounded-md border px-3.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
              ligada
                ? 'border-primary bg-primary font-bold text-primary-foreground'
                : 'border-input bg-card font-semibold text-secondary-foreground hover:border-secondary-foreground hover:text-foreground'
            }`}
          >
            {a.label}
          </button>
        );
      })}
    </div>
  );
}
