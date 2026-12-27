'use client';

import { useEffect, useRef } from 'react';
import { Selo } from '@/components/ui/lista';
import { getCategoria, podePerm } from '@/lib/api';
import { marcasDoPrato, RESPOSTA_ESCRITA, type MarcaEscrita, type PratoDosAvisos } from '@/lib/avisos-ao-cliente';

// AS PEÇAS DOS AVISOS AO CLIENTE (Cadastros › Cardápio): quem pode o quê, com o motivo escrito no lugar do botão, e as marcas do prato.

/** A régua das rotas: mudar o prato é da gestão; conferir o rótulo de um insumo pede também "Estoque: editar". Quem recusa é o servidor. */
const GESTAO = ['presidente', 'gerente', 'supervisao', 'suporte'];
export const daGestao = (): boolean => GESTAO.includes(getCategoria() ?? '');
/** Nulo = pode. */
export function porQueNaoConfere(): string | null {
  if (!daGestao()) return 'Quem confere o rótulo é o presidente, o gerente ou a supervisão.';
  return podePerm('estoque', 'editar') ? null : 'Quem confere o rótulo é quem tem a permissão "Estoque: editar".';
}
export const porQueNaoMuda = (): string | null => (daGestao() ? null : 'Quem muda as marcas do prato é o presidente, o gerente ou a supervisão.');

/** O quadro ainda está na tela? A resposta que chega depois de a pessoa fechar não fecha o que veio no lugar dele. */
export function useAberto(): { readonly current: boolean } {
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => void (aberto.current = false);
  }, []);
  return aberto;
}

/** A marca que o cliente precisa ver primeiro (álcool, prato cru). */
function MarcaForte({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center whitespace-nowrap rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-bold text-foreground">{children}</span>;
}
export function MarcasDoPrato({ p }: { p: PratoDosAvisos }) {
  const marcas = marcasDoPrato(p);
  if (!marcas.length) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {marcas.map((m) => (m.forte ? <MarcaForte key={m.texto}>{m.texto}</MarcaForte> : <Selo key={m.texto}>{m.texto}</Selo>))}
    </span>
  );
}
/** "Sim", "Não" ou "Não informado". */
export const Resposta = ({ r }: { r: MarcaEscrita }) => (r === 'sim' ? <MarcaForte>{RESPOSTA_ESCRITA.sim}</MarcaForte> : <Selo>{RESPOSTA_ESCRITA[r]}</Selo>);
