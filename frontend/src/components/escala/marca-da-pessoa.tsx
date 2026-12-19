'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type RegraDaPessoaNaEscala } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';

// A MARCA DA PESSOA NA ESCALA (frente 2 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Admissão", linhas 2842–2896): "Menor de 18" e "Em admissão" ao lado do nome de quem tem o sinal. A loja recebe só a marca
// (a data de nascimento fica na nuvem), e quem vê a Escala vê a marca — também a supervisão. A tela só mostra: quem barra o
// turno que passa das 22h e a pessoa ainda em admissão é o servidor (as recusas aparecem como as de sempre).

export type MarcaDaPessoa = { menor18: boolean; admissaoPendente: boolean };
export type MarcasDasPessoas = { estado: 'lendo' | 'lido' | 'falhou'; porPessoa: Map<string, MarcaDaPessoa>; ler: () => void };

/** Lê `GET /escala/regras-das-pessoas` uma vez (e no `ler`). Só a leitura mais nova vale (V64); a falha guarda a última boa. */
export function useMarcasDasPessoas(): MarcasDasPessoas {
  const [estado, setEstado] = useState<'lendo' | 'lido' | 'falhou'>('lendo');
  const [porPessoa, setPorPessoa] = useState<Map<string, MarcaDaPessoa>>(() => new Map());
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    setEstado('lendo');
    void leitura(
      () => api.escalaRegrasDasPessoas(),
      (lista: RegraDaPessoaNaEscala[]) => {
        if (!Array.isArray(lista)) {
          setEstado('falhou');
          return;
        }
        setPorPessoa(
          new Map(
            lista
              .filter((r) => r.menor18 === true || r.admissaoPendente === true)
              .map((r) => [r.colaboradorId, { menor18: r.menor18 === true, admissaoPendente: r.admissaoPendente === true }]),
          ),
        );
        setEstado('lido');
      },
      () => setEstado('falhou'),
    );
  }, [leitura]);

  useEffect(() => {
    ler();
  }, [ler]);

  return { estado, porPessoa, ler };
}

/** O texto curto das marcas, para dentro de um `<option>` (" · Menor de 18 · Em admissão"). */
export function textoDaMarca(m: MarcaDaPessoa | undefined): string {
  if (!m) return '';
  return `${m.menor18 ? ' · Menor de 18' : ''}${m.admissaoPendente ? ' · Em admissão' : ''}`;
}

/** As marcas ao lado do nome. `mini` = a célula da grade da semana (letra de 10 px, quebra a linha). */
export function MarcasDaPessoa({ marca, mini = false }: { marca: MarcaDaPessoa | undefined; mini?: boolean }) {
  if (!marca || (!marca.menor18 && !marca.admissaoPendente)) return null;
  const chip = cn(
    'inline-flex items-center whitespace-nowrap rounded-full font-bold text-foreground',
    mini ? 'px-1 py-px text-[10px] leading-tight' : 'px-2 py-0.5 text-xs',
  );
  return (
    <span className={cn('inline-flex flex-wrap gap-1', mini ? 'mt-0.5' : 'ml-1.5 align-middle')}>
      {marca.menor18 && <span className={cn(chip, 'bg-warn/15')}>Menor de 18</span>}
      {marca.admissaoPendente && <span className={cn(chip, 'bg-info/15')}>Em admissão</span>}
    </span>
  );
}
