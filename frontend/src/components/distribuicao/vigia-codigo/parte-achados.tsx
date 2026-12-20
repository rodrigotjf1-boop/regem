'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { GavetaDoAchado } from './gaveta-do-achado';
import {
  type AchadoDaLista,
  type FilaDoHub,
  type FiltroDeSituacao,
  CAMPO,
  CARTAO,
  LinkDeFora,
  NEUTRO,
  Selo,
  SeloDaGravidade,
  SeloDaSituacao,
  diaCurto,
  mensagemDe,
  onde,
  plural,
  quando,
  rotuloDoLink,
} from './comum';

// Parte "Achados" da aba do vigia: as situações com a contagem (filtram), a busca, o tipo e a gravidade — tudo filtrado no
// servidor (V39) — e a gaveta de cada achado. Largo: tabela; estreito: um cartão por achado (nada rola para o lado, V45).

const SITUACOES: [FiltroDeSituacao, string][] = [
  ['atencao', 'Pedem atenção'],
  ['tarefa', 'Virou tarefa'],
  ['corrigido', 'Corrigidos'],
  ['nao_se_aplica', 'Não se aplica'],
  ['todos', 'Todos'],
];

function visto(a: AchadoDaLista): string {
  const vezes = plural(a.vezes, 'vez', 'vezes');
  if (a.situacao === 'voltou') return `${vezes} · visto de novo ${quando(a.ultimoEm)}`;
  if (a.situacao === 'nao_se_aplica') return `${vezes} · calado desde ${diaCurto(a.decididoEm)}`;
  if (a.situacao === 'tarefa' || a.situacao === 'corrigido') return `${vezes} · a última ${quando(a.ultimoEm)}`;
  if (a.vezes === 1) return `${vezes} · ${quando(a.ultimoEm)}${a.ultimaVoltaTipo === 'funda' ? ' (volta funda)' : ''}`;
  return `${vezes} · desde ${quando(a.primeiroEm)}`;
}

function Situacao({ a }: { a: AchadoDaLista }) {
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <SeloDaSituacao s={a.situacao} />
      {a.decisaoLink && (
        <span className="text-xs">
          <LinkDeFora href={a.decisaoLink}>{rotuloDoLink(a.decisaoLink)}</LinkDeFora>
        </span>
      )}
    </span>
  );
}

export function ParteAchados({
  contagens,
  ultimaVoltaEm,
  fila,
  aoMudar,
}: {
  contagens: Record<FiltroDeSituacao, number> | null;
  ultimaVoltaEm: string | null;
  /** As decisões são na fila do hub: a lista daqui é só leitura. */
  fila: FilaDoHub | null;
  aoMudar: () => void;
}) {
  const idBusca = useId();
  const idTipo = useId();
  const idGrav = useId();
  const [situacao, setSituacao] = useState<FiltroDeSituacao>('atencao');
  const [tipo, setTipo] = useState('');
  const [gravidade, setGravidade] = useState('');
  const [busca, setBusca] = useState('');
  const [buscaValendo, setBuscaValendo] = useState('');
  const [lista, setLista] = useState<{ total: number; itens: AchadoDaLista[] } | null>(null);
  const [lendo, setLendo] = useState(true);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState<AchadoDaLista | null>(null);
  const leitura = useRef(0);

  // A busca vale 300 ms depois da última tecla (uma leitura por pausa, não por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaValendo(busca), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const carregar = useCallback(async () => {
    const vez = ++leitura.current;
    setLendo(true);
    setErro('');
    try {
      const r = (await distApi.vigiaCodigoAchados({ situacao, tipo, gravidade, busca: buscaValendo })) as { total: number; itens: AchadoDaLista[] };
      if (vez === leitura.current) setLista(r);
    } catch (e) {
      // A falha guarda o que já estava na tela (V37): só avisa.
      if (vez === leitura.current) setErro(mensagemDe(e, 'Não consegui ler os achados do vigia.'));
    } finally {
      if (vez === leitura.current) setLendo(false);
    }
  }, [situacao, tipo, gravidade, buscaValendo]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const comFiltro = !!(tipo || gravidade || buscaValendo.trim());
  const itens = lista?.itens ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Situação dos achados">
        {SITUACOES.map(([valor, rotulo]) => (
          <button
            key={valor}
            type="button"
            aria-pressed={situacao === valor}
            onClick={() => setSituacao(valor)}
            className={`min-h-10 rounded-full border px-3 text-sm font-semibold ${situacao === valor ? 'border-amber-500 bg-amber-500 text-slate-950' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
          >
            {rotulo}
            {contagens && <span className="ml-1.5 font-mono">{contagens[valor]}</span>}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-[1_1_240px] sm:max-w-sm">
          <label htmlFor={idBusca} className="sr-only">
            Buscar achado
          </label>
          <input id={idBusca} type="search" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={100} placeholder="Buscar por título, arquivo ou regra V" className={CAMPO} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={idTipo} className="text-xs text-slate-300">
            Tipo
          </label>
          <select id={idTipo} value={tipo} onChange={(e) => setTipo(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100">
            <option value="">Todos</option>
            <option value="prova">Com prova</option>
            <option value="suspeita">Suspeitas</option>
          </select>
          <label htmlFor={idGrav} className="text-xs text-slate-300">
            Gravidade
          </label>
          <select id={idGrav} value={gravidade} onChange={(e) => setGravidade(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100">
            <option value="">Todas</option>
            <option value="critica">Crítica</option>
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </select>
        </div>
      </div>

      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">
            {erro} {lista ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!lista && lendo && (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando os achados">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" />
          ))}
        </div>
      )}
      {lista && itens.length === 0 && (
        <p className={`${CARTAO} text-center text-sm text-slate-300`}>
          {comFiltro
            ? 'Nenhum achado com esse filtro. Limpe a busca ou escolha outra situação.'
            : situacao === 'atencao'
              ? `Nada pede atenção.${ultimaVoltaEm ? ` A última volta foi ${quando(ultimaVoltaEm)}.` : ''} Os achados já decididos estão em "Virou tarefa", "Corrigidos" e "Não se aplica".`
              : 'Nenhum achado nesta situação.'}
        </p>
      )}
      {lista && itens.length > 0 && (
        <div className={lendo ? 'opacity-60 transition-opacity motion-reduce:transition-none' : undefined} aria-busy={lendo}>
          <table className="hidden w-full table-fixed text-left text-sm lg:table">
            <caption className="sr-only">Achados do vigia de código</caption>
            <thead className="text-xs text-slate-400">
              <tr className="border-b border-slate-800">
                <th scope="col" className="w-36 py-2 pr-3 font-medium">
                  Gravidade
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Achado
                </th>
                <th scope="col" className="w-56 px-3 py-2 font-medium">
                  Visto
                </th>
                <th scope="col" className="w-36 px-3 py-2 font-medium">
                  Situação
                </th>
                <th scope="col" className="w-24 py-2 pl-3 font-medium">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {itens.map((a) => (
                <tr key={a.id} className="border-b border-slate-800/70 align-top">
                  <td className="py-2.5 pr-3">
                    <span className="flex flex-wrap gap-1">
                      <SeloDaGravidade g={a.gravidade} />
                      {a.tipo === 'suspeita' && <Selo tom="neutro">Suspeita</Selo>}
                    </span>
                  </td>
                  <td className="min-w-0 px-3 py-2.5">
                    <span className="block break-words font-semibold text-slate-100">{a.titulo}</span>
                    <span className="block break-all font-mono text-xs text-slate-400">
                      {onde(a)}
                      {a.regra ? ` · ${a.regra}` : ''}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-300">{visto(a)}</td>
                  <td className="px-3 py-2.5">
                    <Situacao a={a} />
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button type="button" className={NEUTRO} onClick={() => setAberto(a)}>
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-2 lg:hidden">
            {itens.map((a) => (
              <li key={a.id} className={`${CARTAO} space-y-1.5`}>
                <p className="flex flex-wrap gap-1.5">
                  <SeloDaGravidade g={a.gravidade} />
                  {a.tipo === 'suspeita' && <Selo tom="neutro">Suspeita</Selo>}
                  <SeloDaSituacao s={a.situacao} />
                </p>
                <p className="break-words text-sm font-semibold text-slate-100">{a.titulo}</p>
                <p className="break-all font-mono text-xs text-slate-400">
                  {onde(a)}
                  {a.regra ? ` · ${a.regra}` : ''}
                </p>
                <p className="text-xs text-slate-300">{visto(a)}</p>
                {a.decisaoLink && (
                  <p className="text-xs">
                    <LinkDeFora href={a.decisaoLink}>{rotuloDoLink(a.decisaoLink)}</LinkDeFora>
                  </p>
                )}
                <button type="button" className={`${NEUTRO} w-full`} onClick={() => setAberto(a)}>
                  Abrir
                </button>
              </li>
            ))}
          </ul>
          {lista.total > itens.length && (
            <p className="mt-2 text-xs text-slate-400">
              Mostrando os {itens.length} primeiros de {lista.total.toLocaleString('pt-BR')}. Use a busca ou os filtros para achar os outros.
            </p>
          )}
        </div>
      )}
      {aberto && (
        <GavetaDoAchado
          id={aberto.id}
          tituloDaLista={aberto.titulo}
          fila={fila}
          aoFechar={() => setAberto(null)}
          aoMudar={() => {
            void carregar();
            aoMudar();
          }}
        />
      )}
    </div>
  );
}
