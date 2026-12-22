'use client';

import { useCallback, useEffect, useState } from 'react';
import { MonitorCog } from 'lucide-react';
import { api } from '@/lib/api';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { lerAbertura, resumoDaAbertura } from '@/lib/abertura-do-kds';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2,
  type Situacao,
} from '@/components/ui/lista';
import { GavetaAberturaKds, tipoDaTela, type TelaDeKds } from './gaveta-abertura-kds';

/* eslint-disable @typescript-eslint/no-explicit-any */

const ID_TITULO = 'telas-kds-titulo';
const SITUACOES: Situacao<TelaDeKds>[] = [
  { rotulo: 'Configuradas', filtro: (t) => !!t.abertura },
  { rotulo: 'O aparelho escolhe', filtro: (t) => !t.abertura },
];

/**
 * Configurações › Produção & KDS › "Telas de KDS" (pedido do dono, 02/12/2026; mig 547): os KDS cadastrados e como cada um
 * abre. Lista no modelo do Estoque (contagem, situações, busca e filtros, ação na linha); configurar em gaveta. Só aparece
 * para o presidente e para o gerente com a permissão "Como cada KDS abre" — o servidor confere de novo ao salvar.
 */
export function TelasDeKds() {
  const [telas, setTelas] = useState<TelaDeKds[] | null>(null);
  const [lojas, setLojas] = useState<Record<string, string>>({});
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [tipo, setTipo] = useState('');
  const [loja, setLoja] = useState('');
  const [editando, setEditando] = useState<TelaDeKds | null>(null);

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const [ts, us] = await Promise.all([
        api.kdsTelas(),
        // O nome das lojas é só para a coluna: sem a permissão das unidades, a coluna mostra o que dá (V37: "não li" ≠ vazio).
        api.unidades().catch(() => null),
      ]);
      const lista = (Array.isArray(ts) ? ts : []).map((t: any) => ({
        id: String(t.id),
        nome: String(t.nome ?? ''),
        escopo: t.escopo ?? null,
        unidadeId: t.unidadeId ?? null,
        abertura: lerAbertura(t.escopo ?? null, t.abertura),
      }));
      setTelas(lista);
      if (Array.isArray(us)) setLojas(Object.fromEntries(us.map((u: any) => [String(u.id), String(u.nome ?? '')])));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os KDS.');
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (erro && telas === null)
    return (
      <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
        <span role="alert">Não deu para carregar os KDS: {erro}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>
          Tentar de novo
        </Button>
      </Card>
    );
  if (telas === null) return <SkeletonList rows={4} />;

  const nomeDaLoja = (t: TelaDeKds) => (t.unidadeId ? lojas[t.unidadeId] || 'Loja' : 'Todas as lojas');
  const variasLojas = new Set(telas.map((t) => t.unidadeId ?? '')).size > 1;
  const b = semAcento(busca);
  const base = telas.filter(
    (t) => (!b || semAcento(t.nome).includes(b)) && (!tipo || tipoDaTela(t.escopo) === tipo) && (!loja || nomeDaLoja(t) === loja),
  );
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || tipo || loja || sit >= 0);
  const limpar = () => {
    setBusca('');
    setTipo('');
    setLoja('');
    setSit(-1);
  };

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Telas de KDS" total={telas.length} mostrando={linhas.length} um="KDS" varios="KDS" />
      <p className={`max-w-3xl text-sm ${texto2}`}>
        Como cada KDS cadastrado abre: o canal, os filtros que ficam ligados, por pedido ou por item, a letra, o tema e o som. O canal também
        decide os pedidos que o KDS recebe (balcão ou entrega). A tela carrega isso sempre que abre, e na cozinha só muda com a senha de um
        gerente ou do presidente.
      </p>
      {erro && (
        <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm" role="alert">
          Não deu para atualizar a lista: {erro}
        </p>
      )}
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
      <Filtros>
        <FiltroBusca id="telas-kds-busca" valor={busca} aoMudar={setBusca} placeholder="Nome do KDS" />
        <FiltroSelect id="telas-kds-tipo" rotulo="Tipo de tela" todos="Todos os tipos" opcoes={distintos(telas, (t) => tipoDaTela(t.escopo))} valor={tipo} aoMudar={setTipo} />
        {variasLojas && (
          <FiltroSelect id="telas-kds-loja" rotulo="Loja" todos="Todas" opcoes={distintos(telas, nomeDaLoja)} valor={loja} aoMudar={setLoja} />
        )}
      </Filtros>
      {telas.length === 0 ? (
        <Vazio>Nenhum KDS cadastrado. Cadastre a tela em Configurações › Equipamentos.</Vazio>
      ) : linhas.length === 0 ? (
        <Vazio aoLimpar={limpar} />
      ) : (
        <ListaDados
          legenda="Os KDS cadastrados e como cada um abre"
          linhas={linhas}
          chave={(t) => t.id}
          nome={(t) => t.nome}
          colunas={[
            {
              titulo: 'KDS',
              celula: (t) => <NomeComApoio nome={t.nome} apoio={variasLojas ? `${tipoDaTela(t.escopo)} · ${nomeDaLoja(t)}` : tipoDaTela(t.escopo)} />,
            },
            {
              titulo: 'Abre assim',
              celula: (t) => (t.abertura ? <span>{resumoDaAbertura(t.escopo, t.abertura)}</span> : <Selo>o aparelho escolhe</Selo>),
            },
            {
              titulo: 'Configurado',
              celula: (t) =>
                t.abertura ? (
                  <span className={texto2}>
                    {t.abertura.por ? `${t.abertura.por}, ` : ''}
                    {dataHoraNaLoja(t.abertura.em)}
                  </span>
                ) : (
                  <span className={texto2}>—</span>
                ),
            },
          ]}
          acoes={() => [{ rotulo: 'Configurar', icone: MonitorCog, aoClicar: setEditando, tom: 'primaria' as const }]}
        />
      )}
      {filtrando && linhas.length > 0 && (
        <p>
          <Button type="button" variant="outline" size="sm" onClick={limpar}>
            Limpar filtros
          </Button>
        </p>
      )}

      {editando && (
        <GavetaAberturaKds
          tela={editando}
          nomeDaLoja={variasLojas ? nomeDaLoja(editando) : null}
          voltarPara={ID_TITULO}
          aoFechar={() => setEditando(null)}
          aoSalvar={(abertura) => {
            setTelas((ts) => (ts ?? []).map((t) => (t.id === editando.id ? { ...t, abertura: lerAbertura(t.escopo, abertura) } : t)));
            setEditando(null);
          }}
        />
      )}
    </section>
  );
}
