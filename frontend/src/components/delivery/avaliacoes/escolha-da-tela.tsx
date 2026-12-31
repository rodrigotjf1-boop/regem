'use client';

import { useEffect, useState } from 'react';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api, getCategoria } from '@/lib/api';
import { Avaliacoes } from './avaliacoes';
import { AvaliacoesDeTodos } from './avaliacoes-de-todos';
import { RegistroDoMes } from './registro/registro-do-mes';

type Parte = 'todos' | 'cardapio' | 'registro';
const PARTES: { key: Parte; label: string }[] = [
  { key: 'todos', label: 'Todos os lugares' },
  { key: 'cardapio', label: 'Só do cardápio' },
  { key: 'registro', label: 'Registro do mês' },
];

/**
 * Qual tela de avaliações esta empresa vê. Com a peça ligada (`avaliacoes_com_resposta`), a lista de todos os lugares, e a de sempre ao lado: é
 * nela que ficam os números do período e quem avaliou. O registro do mês é do presidente e do gerente. Desligada, sem resposta ou no servidor da loja, só a de sempre.
 */
export function EscolhaDaTela() {
  const [ligada, setLigada] = useState<boolean | null>(NO_SERVIDOR_DA_LOJA ? false : null);
  const [parte, setParte] = useState<Parte>('todos');
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    let vale = true;
    api
      .modulosMeus()
      .then((m: { avaliacoes_com_resposta?: boolean } | null) => vale && setLigada(m?.avaliacoes_com_resposta === true))
      .catch(() => vale && setLigada(false));
    return () => {
      vale = false;
    };
  }, []);

  if (ligada === null)
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Abrindo as avaliações
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (!ligada) return <Avaliacoes />;
  // Lido só aqui, depois da resposta do servidor: o primeiro desenho da página é o mesmo para todos.
  const gestor = ['presidente', 'gerente'].includes(getCategoria() ?? '');
  return (
    <div className="space-y-5">
      <Partes partes={gestor ? PARTES : PARTES.filter((p) => p.key !== 'registro')} ativa={parte} aoEscolher={setParte} rotulo="Partes de Avaliações" />
      {parte === 'todos' ? <AvaliacoesDeTodos /> : parte === 'registro' ? <RegistroDoMes /> : <Avaliacoes />}
    </div>
  );
}
