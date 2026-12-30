'use client';

import { useMemo } from 'react';
import { Eye } from 'lucide-react';
import { emReais } from '@/lib/conciliacao';
import { emUnidades, faixaDaSobra, menosOnde, oQueFalta, oQueFicouDeFora, situacoesDaLista, TOM_DO_TIPO, type PratoNaTela, type TelaDoLucro, type Tipo } from '@/lib/lucro-do-prato';
import { Bloco } from '@/components/conciliacao/quadro';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, type Situacao,
} from '@/components/ui/lista';
import { Valor } from './pecas';

export const ID_DA_LISTA = 'lucro-titulo';
const SEM_GRUPO = '-';

export type FiltroDosPratos = { tipo: Tipo | null; grupo: string; busca: string };
export const SEM_FILTRO: FiltroDosPratos = { tipo: null, grupo: '', busca: '' };

/** O selo da situação. Com os quatro tipos desligados, o que não perde nem está sem custo é só "Sem prejuízo". */
export function SeloDoTipo({ p, t }: { p: Pick<PratoNaTela, 'tipo'>; t: Pick<TelaDoLucro, 'textos' | 'mostrarTipos'> }) {
  return (
    <Selo tom={TOM_DO_TIPO[p.tipo]} quebrar>
      {!t.mostrarTipos && p.tipo === 'sem_tipo' ? 'Sem prejuízo' : t.textos.tipos[p.tipo].nome}
    </Selo>
  );
}

export function ListaDePratos({ t, f, aoFiltrar, aoAbrir }: { t: TelaDoLucro; f: FiltroDosPratos; aoFiltrar: (m: Partial<FiltroDosPratos>) => void; aoAbrir: (prato: string) => void }) {
  const grupos = useMemo(() => {
    const deles = new Map<string, string>();
    for (const p of t.pratos) deles.set(p.grupoId ?? SEM_GRUPO, p.grupo ?? 'Sem grupo');
    return [...deles].map(([v, rotulo]) => ({ v, rotulo }));
  }, [t.pratos]);
  // O tipo que só aparece quando algum prato está nele não ocupa lugar vazio.
  const tipos = situacoesDaLista(t.mostrarTipos).filter((x) => x !== 'sem_tipo' || t.pratos.some((p) => p.tipo === x));
  const situacoes: Situacao<PratoNaTela>[] = tipos.map((x) => ({
    rotulo: t.textos.tipos[x].nome,
    filtro: (p) => p.tipo === x,
    tom: x === 'preju' ? 'critico' : x === 'custo' || x === 'vs' ? 'aviso' : undefined,
  }));
  const procura = semAcento(f.busca.trim());
  const base = t.pratos.filter((p) => (!f.grupo || (p.grupoId ?? SEM_GRUPO) === f.grupo) && (!procura || semAcento(`${p.nome} ${p.grupo ?? ''}`).includes(procura)));
  const sit = f.tipo ? tipos.indexOf(f.tipo) : -1;
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  const fora = oQueFicouDeFora(t.fora);

  return (
    <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
      <TituloLista id={ID_DA_LISTA} titulo="Os pratos" total={t.pratos.length} mostrando={linhas.length} um="prato" varios="pratos" />
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={(i) => aoFiltrar({ tipo: i < 0 ? null : tipos[i] })} todas={{ rotulo: 'Todos', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="lucro-busca" valor={f.busca} aoMudar={(busca) => aoFiltrar({ busca })} placeholder="Buscar prato" />
        <FiltroSelect id="lucro-grupo" rotulo="Grupo" todos="Todos os grupos" opcoes={grupos} valor={f.grupo} aoMudar={(grupo) => aoFiltrar({ grupo })} />
      </Filtros>
      {linhas.length === 0 ? (
        <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
          <span>
            <b className="block">Nenhum prato com esse filtro</b>
            Mude a busca, o filtro ou a situação.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => aoFiltrar(SEM_FILTRO)}>
            Limpar filtros
          </Button>
        </Card>
      ) : (
        <ListaDados
          legenda="Os pratos, com o que vendeu e o que sobra de cada um"
          linhas={linhas}
          chave={(p) => p.id}
          nome={(p) => p.nome}
          colunas={[
            { titulo: 'Prato', classe: 'min-w-48', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.grupo ?? 'Sem grupo'} /> },
            { titulo: 'Vendeu', celula: (p) => <Valor>{emUnidades(p.vendeu)}</Valor> },
            {
              titulo: 'Sobra em cada um',
              classe: 'min-w-44',
              celula: (p) => {
                const [pior, melhor] = faixaDaSobra(p);
                const menos = menosOnde(p, t.textos);
                return p.resumo ? (
                  <span className="inline-block min-w-0">
                    <Valor>{pior}</Valor>
                    {melhor && (
                      <>
                        {' a '}
                        <Valor>{melhor}</Valor>
                      </>
                    )}
                    {menos && <span className={`block text-xs ${texto2}`}>{menos}</span>}
                  </span>
                ) : (
                  <span className="break-words">{p.falta ? oQueFalta(p.falta) : 'Não dá para dizer'}</span>
                );
              },
            },
            { titulo: 'Sobrou em 30 dias', celula: (p) => (p.resumo ? <Valor forte>{emReais(p.resumo.sobrou)}</Valor> : <span>Não dá para dizer</span>) },
            { titulo: 'Situação', classe: 'min-w-40', celula: (p) => <SeloDoTipo p={p} t={t} /> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (p) => aoAbrir(p.id) }]}
        />
      )}
      {fora.length > 0 && (
        <Bloco titulo="O que não entrou na conta">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {fora.map((x) => (
              <li key={x} className="break-words">
                {x}
              </li>
            ))}
          </ul>
        </Bloco>
      )}
    </section>
  );
}
