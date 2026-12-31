'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { CAMPO, CARTAO, NEUTRO, PRIMARIO, mensagemDe } from './vigia-codigo/comum';
import { type FiltroDaRegra, type PainelDasRegras, type RegraAberta, type RegraNoConsole, SITUACOES, SeloDaRegra, dataBr, folgaNaLista, quemEspera } from './regras-por-cidade/comum';
import { GavetaDaRegra } from './regras-por-cidade/gaveta-da-regra';
import { GavetaDeEditarRegra } from './regras-por-cidade/gaveta-de-editar';

// Console da distribuição → aba "Regras por cidade" (protótipo `mockups/regem-vencimentos.html`, aprovado pelo dono em
// 21/12/2026; fase V3 dos Vencimentos, mig 605). Cada linha diz o papel, onde a regra vale, o prazo, a folga sugerida e quando
// a norma foi conferida. A loja vê o resultado e o endereço da norma, nunca esta tela. Diretoria e Técnico; a situação e a
// busca são filtradas no servidor (V39). Largo: tabela; estreito: um cartão por regra (nada rola para o lado, V45).

type Aberta = { modo: 'ver'; id: string; papel: string; aviso?: string } | { modo: 'editar'; regra: RegraAberta } | { modo: 'criar' };

export function RegrasPorCidadeNoConsole({ aoContar }: { aoContar?: (conferirDeNovo: number) => void }) {
  const idBusca = useId();
  const [situacao, setSituacao] = useState<FiltroDaRegra>('todas');
  const [busca, setBusca] = useState('');
  const [buscaValendo, setBuscaValendo] = useState('');
  const [painel, setPainel] = useState<PainelDasRegras | null>(null);
  const [lendo, setLendo] = useState(true);
  const [erro, setErro] = useState('');
  const [aberta, setAberta] = useState<Aberta | null>(null);
  const ler = useRef(soAMaisNova()).current;
  // O número ao lado da aba sobe pela ref: uma função nova a cada desenho da página não pode refazer a leitura.
  const contar = useRef(aoContar);
  contar.current = aoContar;

  // A busca vale 300 ms depois da última tecla (uma leitura por pausa, não por letra).
  useEffect(() => {
    const relogio = setTimeout(() => setBuscaValendo(busca.trim()), 300);
    return () => clearTimeout(relogio);
  }, [busca]);

  const carregar = useCallback(() => {
    setLendo(true);
    setErro('');
    return ler(
      () => distApi.regrasPorCidade({ situacao, busca: buscaValendo }) as Promise<PainelDasRegras>,
      (p) => {
        setPainel(p);
        // Com busca, as contagens são só do que a busca achou: o número da aba é o de tudo.
        if (!buscaValendo) contar.current?.(p.semMigration ? 0 : p.contagens.conferir_de_novo);
      },
      (e) => setErro(mensagemDe(e, 'Não consegui ler as regras.')),
      () => setLendo(false),
    );
  }, [situacao, buscaValendo, ler]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const vivo = painel && !painel.semMigration ? painel : null;
  const itens = vivo?.itens ?? [];
  const ver = (r: RegraNoConsole) => setAberta({ modo: 'ver', id: r.id, papel: r.papel });

  return (
    <section className="space-y-3" aria-labelledby="regras-por-cidade-titulo">
      <div className="min-w-0">
        <h2 id="regras-por-cidade-titulo" className="text-sm font-semibold text-slate-100">
          Regras por cidade
        </h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-300">
          O prazo e a norma de cada papel da loja, por lugar: a da cidade vence a do estado, e a do estado vence a do Brasil. Regra sem conferência há mais de 180 dias vai para &quot;Conferir de novo&quot; e continua valendo por mais 30. Depois disso ela sai do cálculo, e a loja passa a usar só a data do papel.
          {itens.some((r) => r.doDia) && ' O limite do vale é diferente: a leitura vale só no dia, e quem pede é a loja que vai escrever à operadora.'}
        </p>
      </div>

      {painel?.semMigration && (
        <p className={`${CARTAO} text-sm text-amber-100`} role="status">
          A tabela das regras ainda não existe nesta nuvem (migration 605). As regras aparecem depois da migration.
        </p>
      )}

      {!painel?.semMigration && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Situação das regras">
            {SITUACOES.map(([valor, rotulo]) => (
              <button
                key={valor}
                type="button"
                aria-pressed={situacao === valor}
                onClick={() => setSituacao(valor)}
                className={`min-h-10 rounded-full border px-3 text-sm font-semibold ${situacao === valor ? 'border-amber-500 bg-amber-500 text-slate-950' : 'border-slate-600 text-slate-300 hover:bg-slate-800'}`}
              >
                {rotulo}
                {vivo && <span className="ml-1.5 font-mono">{vivo.contagens[valor]}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="min-w-0 flex-[1_1_220px] sm:max-w-sm">
              <label htmlFor={idBusca} className="mb-1 block text-xs text-slate-300">
                Buscar
              </label>
              <input id={idBusca} type="search" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={60} placeholder="Papel, cidade ou estado" autoComplete="off" className={CAMPO} />
            </div>
            <button type="button" className={PRIMARIO} disabled={!vivo} onClick={() => setAberta({ modo: 'criar' })}>
              ＋ Nova regra
            </button>
          </div>
        </>
      )}

      {erro && (
        <div className={`${CARTAO} flex flex-wrap items-center justify-between gap-3`} role="alert">
          <p className="text-sm text-red-300">
            {erro} {painel ? 'O que já estava aqui não foi apagado.' : ''}
          </p>
          <button type="button" className={NEUTRO} onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </div>
      )}
      {!painel && lendo && (
        <div className="space-y-2" aria-busy="true" aria-label="Carregando as regras">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-800/60 motion-reduce:animate-none" />
          ))}
        </div>
      )}
      {vivo && itens.length === 0 && (
        <div className={`${CARTAO} text-center text-sm text-slate-300`}>
          <p className="font-semibold text-slate-100">Nenhuma regra nesta situação</p>
          <p className="mt-1">Mude a situação ou a busca.</p>
        </div>
      )}
      {vivo && itens.length > 0 && (
        <div className={lendo ? 'opacity-60 transition-opacity motion-reduce:transition-none' : undefined} aria-busy={lendo}>
          <table className="hidden w-full table-fixed text-left text-sm lg:table">
            <caption className="sr-only">Regras por cidade</caption>
            <thead className="text-xs text-slate-400">
              <tr className="border-b border-slate-800">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Papel
                </th>
                <th scope="col" className="w-40 px-3 py-2 font-medium">
                  Onde vale
                </th>
                <th scope="col" className="w-52 px-3 py-2 font-medium">
                  Prazo
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Folga
                </th>
                <th scope="col" className="w-28 px-3 py-2 font-medium">
                  Conferida
                </th>
                <th scope="col" className="w-40 px-3 py-2 font-medium">
                  Situação
                </th>
                <th scope="col" className="w-28 py-2 pl-3 font-medium">
                  <span className="sr-only">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {itens.map((r) => (
                <tr key={r.id} className="border-b border-slate-800/70 align-top">
                  <th scope="row" className="break-words py-2.5 pr-3 text-left font-semibold text-slate-100">
                    {r.papel}
                    {quemEspera(r) && <span className="mt-0.5 block text-xs text-amber-100">{quemEspera(r)}</span>}
                  </th>
                  <td className="break-words px-3 py-2.5 text-slate-200">{r.onde}</td>
                  <td className="break-words px-3 py-2.5 text-slate-200">{r.prazo}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-200">{folgaNaLista(r)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-200">{dataBr(r.conferidaEm)}</td>
                  <td className="px-3 py-2.5">
                    <SeloDaRegra r={r} />
                  </td>
                  <td className="py-2 pl-3 text-right">
                    <button type="button" className={NEUTRO} onClick={() => ver(r)} aria-label={`Conferir ${r.papel}, ${r.onde}`}>
                      Conferir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-2 lg:hidden">
            {itens.map((r) => (
              <li key={r.id} className={`${CARTAO} space-y-2`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-semibold text-slate-100">{r.papel}</p>
                  <SeloDaRegra r={r} />
                </div>
                {quemEspera(r) && <p className="break-words text-xs font-semibold text-amber-100">{quemEspera(r)}</p>}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-xs leading-5 text-slate-400">Onde vale</dt>
                  <dd className="break-words text-slate-200">{r.onde}</dd>
                  <dt className="text-xs leading-5 text-slate-400">Prazo</dt>
                  <dd className="break-words text-slate-200">{r.prazo}</dd>
                  <dt className="text-xs leading-5 text-slate-400">Folga</dt>
                  <dd className="font-mono text-xs leading-5 text-slate-200">{folgaNaLista(r)}</dd>
                  <dt className="text-xs leading-5 text-slate-400">Conferida</dt>
                  <dd className="font-mono text-xs leading-5 text-slate-200">{dataBr(r.conferidaEm)}</dd>
                </dl>
                <button type="button" className={`${NEUTRO} w-full`} onClick={() => ver(r)} aria-label={`Conferir ${r.papel}, ${r.onde}`}>
                  Conferir
                </button>
              </li>
            ))}
          </ul>
          {vivo.total > itens.length && (
            <p className="mt-2 text-xs text-slate-400">
              Mostrando as {itens.length} primeiras de {vivo.total.toLocaleString('pt-BR')}. Use a busca ou a situação para achar as outras.
            </p>
          )}
        </div>
      )}

      {aberta?.modo === 'ver' && (
        <GavetaDaRegra
          key={aberta.id}
          id={aberta.id}
          papel={aberta.papel}
          aviso={aberta.aviso}
          aoFechar={() => setAberta(null)}
          aoMudar={() => void carregar()}
          aoEditar={(regra) => setAberta({ modo: 'editar', regra })}
        />
      )}
      {vivo && aberta?.modo === 'criar' && (
        <GavetaDeEditarRegra
          opcoes={vivo.opcoes}
          aoFechar={() => setAberta(null)}
          aoGravar={(r, aviso) => {
            setAberta({ modo: 'ver', id: r.id, papel: r.papel, aviso });
            void carregar();
          }}
          aoReler={() => setAberta(null)}
        />
      )}
      {vivo && aberta?.modo === 'editar' && (
        <GavetaDeEditarRegra
          regra={aberta.regra}
          opcoes={vivo.opcoes}
          aoFechar={() => setAberta({ modo: 'ver', id: aberta.regra.id, papel: aberta.regra.papel })}
          aoGravar={(r, aviso) => {
            setAberta({ modo: 'ver', id: r.id, papel: r.papel, aviso });
            void carregar();
          }}
          aoReler={() => {
            setAberta({ modo: 'ver', id: aberta.regra.id, papel: aberta.regra.papel });
            void carregar();
          }}
        />
      )}
    </section>
  );
}
