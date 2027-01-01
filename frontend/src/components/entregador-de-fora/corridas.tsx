'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { quantos } from '@/lib/conciliacao';
import {
  comoFoiAEntrega, DA_CORRIDA, deAgora, DIAS_DAS_CORRIDAS, fraseDeAgora, NA_RUA, osPedidos, ONDE, quandoFoi, quantoFoi, SITUACOES_DA_CORRIDA, situacaoNaTela, type AsCorridas, type Corrida,
  type SituacaoDaCorrida,
} from '@/lib/entregador-de-fora';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Linha, Linhas, Numero, useRelerComOFoco } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, Vazio, type Coluna } from '@/components/ui/lista';
import { GavetaDaCorrida } from './gaveta-da-corrida';
import { Ir, Lendo, NaoLeu, Painel } from './pecas';

// DELIVERY › ENTREGADORES › DE FORA (protótipo `mockups/regem-entregador-de-fora.html`): cada corrida, do chamado até a porta. Com corrida na
// rua, a tela relê a cada 30 s; sem nenhuma, a cada 2 minutos.

const NAO_LI = 'Não consegui ler as corridas agora. As que estão na rua continuam.';
const ID = 'defora-corridas';
const SEMPRE: ReadonlySet<SituacaoDaCorrida> = new Set(['vindo', 'rua', 'voltou', 'ninguem', 'entregue', 'cancelada']);

export function AsCorridasDeFora() {
  const [dias, setDias] = useState<number>(30);
  const [vez, setVez] = useState(0);
  const buscar = useCallback(() => apiDeFora.corridas(dias), [dias]);
  const { l, carregar } = useLeitura(buscar, vez, NAO_LI);
  const naRua = l.tipo === 'ok' && l.v.corridas.some((c) => NA_RUA.has(c.situacao));
  useEffect(() => lerComAbaVisivel(carregar, naRua ? 30_000 : 120_000), [carregar, naRua]);
  if (l.tipo === 'lendo') return <Lendo oQue="Lendo as corridas" />;
  if (l.tipo === 'erro') return <NaoLeu msg={l.msg} tentar={carregar} />;
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A lista abaixo é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Vista
        r={l.v}
        dias={dias}
        aoMudarDias={(d) => {
          setDias(d);
          setVez((v) => v + 1);
        }}
        aoReler={() => setVez((v) => v + 1)}
      />
    </div>
  );
}

function Vista({ r, dias, aoMudarDias, aoReler }: { r: AsCorridas; dias: number; aoMudarDias: (d: number) => void; aoReler: () => void }) {
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<SituacaoDaCorrida | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const reler = useRelerComOFoco(r, ID, aoReler);
  const agora = deAgora(r);
  const varias = new Set(r.corridas.map((c) => c.lojaId)).size > 1;
  const procura = semAcento(busca);
  const base = r.corridas.filter((c) => !procura || semAcento(`${c.pedidos.map((p) => `${p.numero ?? ''} ${p.bairro ?? ''}`).join(' ')} ${c.loja} ${c.entregador ?? ''}`).includes(procura));
  const chaves = SITUACOES_DA_CORRIDA.filter((s) => SEMPRE.has(s) || s === filtro || r.corridas.some((c) => c.situacao === s));
  const vistas = filtro ? base.filter((c) => c.situacao === filtro) : base;
  const daGaveta = aberta ? (r.corridas.find((c) => c.id === aberta) ?? null) : null;

  const colunas: Coluna<Corrida>[] = [
    { titulo: 'Pedido', classe: 'min-w-56', celula: (c) => <NomeComApoio nome={osPedidos(c)} apoio={[c.pedidos[0]?.bairro, varias ? c.loja : ''].filter(Boolean).join(', ') || undefined} /> },
    {
      titulo: 'Quando',
      celula: (c) => {
        const q = quandoFoi(c, r.agora);
        return (
          <span className="inline-block">
            {q.dia}
            <span className={`block text-xs ${texto2}`}>{q.hora}</span>
          </span>
        );
      },
    },
    {
      titulo: 'Entrega',
      classe: 'min-w-44',
      celula: (c) => (
        <span className="inline-block min-w-0 break-words">
          {comoFoiAEntrega(c)}
          {c.entregador && <span className={`block text-xs ${texto2}`}>{c.entregador}</span>}
        </span>
      ),
    },
    ...(r.valores
      ? [
          {
            titulo: 'Preço',
            celula: (c: Corrida) => {
              const q = quantoFoi(c);
              return (
                <span className="inline-block">
                  <Numero>{q?.texto}</Numero>
                  {q?.apoio && <span className={`block text-xs ${texto2}`}>{q.apoio}</span>}
                </span>
              );
            },
          },
        ]
      : []),
    { titulo: 'Situação', celula: (c) => <Selo tom={situacaoNaTela(c).tom}>{situacaoNaTela(c).nome}</Selo> },
  ];

  return (
    <>
      {agora.length > 0 && (
        <Painel id="defora-agora" titulo="Agora" data="agora">
          <Linhas>
            {agora.map((c) => (
              <Linha key={c.id} titulo={`${osPedidos(c)}${varias ? `, ${c.loja}` : ''}`} texto={fraseDeAgora(c)}>
                <span className="flex flex-wrap items-center gap-2">
                  <Selo tom={situacaoNaTela(c).tom}>{situacaoNaTela(c).nome}</Selo>
                  <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${osPedidos(c)}`} onClick={() => setAberta(c.id)}>
                    Abrir
                  </Button>
                </span>
              </Linha>
            ))}
          </Linhas>
        </Painel>
      )}
      <section aria-labelledby={ID} className="space-y-3">
        <TituloLista
          id={ID}
          titulo="As corridas"
          total={r.corridas.length}
          mostrando={vistas.length}
          um="corrida"
          varios="corridas"
          extra={`últimos ${r.dias} dias${r.total > r.corridas.length ? `, as ${r.corridas.length} mais novas de ${r.total}` : ''}`}
        />
        {r.corridas.length > 0 && (
          <Situacoes
            base={base}
            opcoes={chaves.map((s) => ({ rotulo: DA_CORRIDA[s].filtro, filtro: (c: Corrida) => c.situacao === s, tom: DA_CORRIDA[s].tom === 'critico' ? ('critico' as const) : DA_CORRIDA[s].tom === 'aviso' ? ('aviso' as const) : undefined }))}
            valor={filtro ? chaves.indexOf(filtro) : -1}
            aoMudar={(i) => setFiltro(i < 0 ? null : chaves[i])}
          />
        )}
        <Filtros>
          <FiltroBusca id={`${ID}-busca`} valor={busca} aoMudar={setBusca} placeholder="Buscar pelo pedido" />
          <FiltroSelect
            id={`${ID}-dias`}
            rotulo="Período"
            valor={String(dias)}
            aoMudar={(v) => aoMudarDias(Number(v))}
            opcoes={DIAS_DAS_CORRIDAS.map((d) => ({ v: String(d), rotulo: `${d} dias` }))}
          />
        </Filtros>
        {vistas.length ? (
          <ListaDados
            legenda="As corridas de entregadores de fora, com o serviço, a hora e o preço"
            linhas={vistas}
            chave={(c) => c.id}
            nome={(c) => `${osPedidos(c)}, ${quandoFoi(c, r.agora).dia}`}
            colunas={colunas}
            acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (c) => setAberta(c.id) }]}
          />
        ) : r.corridas.length ? (
          <Vazio
            aoLimpar={() => {
              setBusca('');
              setFiltro(null);
            }}
          />
        ) : (
          <EmptyState
            title={`Nenhuma corrida nos últimos ${quantos(r.dias, 'dia', 'dias')}`}
            description="Quando faltar entregador, o Regem propõe um de fora no Painel do Delivery."
            action={<Ir para={ONDE.quemLeva}>Quem leva?</Ir>}
          />
        )}
      </section>
      {daGaveta && <GavetaDaCorrida key={daGaveta.id} c={daGaveta} agora={r.agora} aoMudar={reler} aoFechar={() => setAberta(null)} voltarPara={ID} />}
    </>
  );
}
