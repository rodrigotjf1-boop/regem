'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { ordenarFila, type CasoDaFila, type OrdemDaFila, type useFilaDeAtendimento } from '@/lib/atendimento';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import {
  SEM_FILTRO,
  casoCasaComABusca,
  filtrosQueValem,
  passaNaAba,
  passaNoFiltro,
  type AbaDaFila,
  type FiltrosDaFila,
  type VistaDaFila,
} from './filtros';

/** O que a região da fila mostra: a vista do menu, a aba, a ordem, a busca e os filtros — e a lista que sai disso. */
export function useFilaNaTela(fila: ReturnType<typeof useFilaDeAtendimento>, temConversas: boolean, agora: number | null) {
  const { casos, recados, paraOResponsavel, eu } = fila;
  const [vista, setVista] = useState<VistaDaFila>('fila');
  const [aba, setAba] = useState<AbaDaFila>('abertos');
  const [ordem, setOrdem] = useState<OrdemDaFila>('prioridade');
  const [busca, setBusca] = useState('');
  const [filtros, setFiltros] = useState<FiltrosDaFila>(SEM_FILTRO);

  const [resolvidos, setResolvidos] = useState<CasoDaFila[] | null>(null);
  const [erroDosResolvidos, setErroDosResolvidos] = useState(false);
  const lerAMaisNova = useRef(soAMaisNova()).current;
  const lerResolvidos = useCallback(
    () =>
      lerAMaisNova(
        () => api.atendimentoResolvidos() as Promise<CasoDaFila[]>,
        (r) => {
          setResolvidos(r);
          setErroDosResolvidos(false);
        },
        () => setErroDosResolvidos(true),
      ),
    [lerAMaisNova],
  );
  useEffect(() => {
    if (vista === 'resolvidos') void lerResolvidos();
  }, [vista, lerResolvidos]);

  // A vista que deixou de existir (o robô desligou, os recados entraram na fila porque a equipe começou) volta para a fila.
  const sumiu = (vista === 'conversas' && !temConversas) || (vista === 'abertura' && !recados.length) || (vista === 'responsavel' && !paraOResponsavel.length);
  useEffect(() => {
    if (sumiu) setVista('fila');
  }, [sumiu]);

  const base = vista === 'resolvidos' ? resolvidos : vista === 'abertura' ? recados : vista === 'responsavel' ? paraOResponsavel : casos;
  const valem = useMemo(() => filtrosQueValem(filtros, vista), [filtros, vista]);
  // O relógio da tela bate a cada segundo; a lista só depende dele no "Passou do alvo".
  const agoraDoFiltro = valem.passou ? agora : null;
  const visiveis = useMemo(() => {
    const lista = (base ?? []).filter((c) => (vista !== 'fila' || passaNaAba(c, aba, eu)) && passaNoFiltro(c, valem, agoraDoFiltro) && casoCasaComABusca(c, busca));
    return vista === 'fila' ? ordenarFila(lista, ordem) : lista;
  }, [base, vista, aba, eu, valem, agoraDoFiltro, busca, ordem]);

  /** "Ver fila completa": nada fica no caminho. */
  const limpar = useCallback(() => {
    setBusca('');
    setFiltros(SEM_FILTRO);
    setAba('abertos');
  }, []);

  return {
    vista,
    irPara: setVista,
    aba,
    setAba,
    ordem,
    setOrdem,
    busca,
    setBusca,
    filtros: valem,
    mudarFiltros: useCallback((f: Partial<FiltrosDaFila>) => setFiltros((antes) => ({ ...antes, ...f })), []),
    limpar,
    resolvidos,
    lerResolvidos,
    lida: vista === 'resolvidos' ? resolvidos !== null : fila.lida,
    erro: vista === 'resolvidos' ? erroDosResolvidos : fila.erro,
    quantosNaBase: base?.length ?? 0,
    visiveis,
  };
}
export type FilaNaTela = ReturnType<typeof useFilaNaTela>;
