'use client';

import { useEffect, useState } from 'react';
import { LineChart, TrendingUp } from 'lucide-react';
import { getCategoria, podePerm } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { SITUACOES_DO_PRECO, faixaDosPrecos, mandaAoFornecedor, situacaoDoPreco, type ListaDosPrecos, type PrecoNaLista } from '@/lib/compras-prontas';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { CotacoesAbertas } from '@/components/compras/cotacao/cotacoes-abertas';
import { GavetaDaCotacao } from '@/components/compras/cotacao/gaveta-da-cotacao';
import type { CotacaoAAbrir } from '@/components/compras/cotacao/nova-cotacao';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { useLeitura } from '@/components/relatorios/leitura';
import { GavetaDoPreco } from './precos/gaveta-do-preco';

// ESTOQUE › PREÇOS (protótipo `mockups/regem-compras-e-fornecedores.html`, "Preços e cotação"; CF-6 e CF-7): o preço da última nota de
// cada insumo contra a nota anterior e contra o que a Conab publica no estado da loja, e as cotações abertas. As contas e as frases são
// do servidor; aqui se procura, se filtra e se abre a gaveta. Só para quem tem "Ver valores em R$": a porta recusa os outros.

const ID_TITULO = 'precos-titulo';
const SITUACOES: Situacao<PrecoNaLista>[] = SITUACOES_DO_PRECO.map(({ id, rotulo, tom }) => ({
  rotulo, filtro: (p) => p.situacoes.includes(id), tom: tom === 'critico' || tom === 'aviso' ? tom : undefined,
}));
/** Os outros estão na lista, nas situações. */
const NA_FAIXA = 5;
const embaixo = `block text-xs ${texto2}`;

export function PrecosSecao() {
  const leitura = useLeitura(apiCompras.precos, 'precos');
  const cotacoes = useLeitura(apiCompras.cotacoes, 'cotacoes');
  const [aberto, setAberto] = useState<Pick<PrecoNaLista, 'itemId' | 'nome'> | null>(null);
  const [cotacao, setCotacao] = useState<CotacaoAAbrir | null>(null);
  const podeMudar = podePerm('estoque', 'criar');
  const { dados, erro, carregando, falhaAoAtualizar, semAcesso, recarregar } = leitura;

  // `?insumo=<id>` e `?cotacao=<id>` abrem direto: é por onde um aviso manda a pessoa. O nome chega com a leitura da gaveta.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const [insumo, daCotacao] = [q.get('insumo'), q.get('cotacao')];
    if (!insumo && !daCotacao) return;
    if (daCotacao) setCotacao({ id: daCotacao });
    else if (insumo) setAberto({ itemId: insumo, nome: 'Insumo' });
    // O endereço já foi atendido: recarregar a página não abre a gaveta de novo.
    window.history.replaceState(null, '', `${window.location.pathname}?aba=precos`);
  }, []);

  if (semAcesso)
    return <EmptyState icon={<TrendingUp className="h-6 w-6" aria-hidden="true" />} title="Os preços aparecem para quem vê valores" description="Peça a permissão “Ver valores em R$” a quem cuida dos perfis." />;
  const deNovo = (
    <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={recarregar} disabled={carregando}>
      {carregando ? 'Tentando…' : 'Tentar de novo'}
    </Button>
  );
  if (!dados)
    return erro ? (
      <Faixa tom="critico" alerta titulo="Não consegui carregar os preços agora." texto={`As notas continuam guardadas. ${erro}`}>{deNovo}</Faixa>
    ) : (
      <div aria-busy="true">
        <p className="sr-only" role="status">Carregando os preços…</p>
        <SkeletonList rows={5} />
      </div>
    );
  return (
    <>
      {falhaAoAtualizar && (
        <div className="mb-3">
          <Faixa tom="aviso" alerta titulo="Não consegui atualizar os preços." texto={`${falhaAoAtualizar} Aparecem os da última leitura.`}>{deNovo}</Faixa>
        </div>
      )}
      <ListaDePrecos lista={dados} aoAbrir={setAberto}>
        <CotacoesAbertas leitura={cotacoes} podeCotar={podeMudar && dados.precos.length > 0} aoAbrir={setCotacao} />
      </ListaDePrecos>
      {aberto && (
        <GavetaDoPreco key={aberto.itemId} itemId={aberto.itemId} nome={aberto.nome} podeMudar={podeMudar} voltarPara={ID_TITULO} aoFechar={() => setAberto(null)} aoMudar={recarregar}
          aoCriarCotacao={cotacoes.recarregar}
          aoCotar={(c) => {
            setAberto(null);
            setCotacao(c);
            cotacoes.recarregar();
          }} />
      )}
      {cotacao && (
        <GavetaDaCotacao key={cotacao.id} abrir={cotacao} podeMudar={podeMudar} manda={mandaAoFornecedor(getCategoria())} voltarPara={ID_TITULO} aoFechar={() => setCotacao(null)}
          aoMudar={cotacoes.recarregar} />
      )}
    </>
  );
}

function ListaDePrecos({ lista, aoAbrir, children }: { lista: ListaDosPrecos; aoAbrir: (p: PrecoNaLista) => void; children: React.ReactNode }) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const { precos, semPrecoNovo, semMercado } = lista;
  const b = semAcento(busca);
  const base = precos.filter((p) => !b || semAcento(`${p.nome} ${p.fornecedor ?? ''}`).includes(b));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const faixa = faixaDosPrecos(precos);
  const limpar = () => { setBusca(''); setSit(-1); };

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Preços" total={precos.length} mostrando={linhas.length} um="insumo" varios="insumos" extra="pela última nota de cada um" />
      {children}
      {precos.length === 0 ? (
        <EmptyState icon={<TrendingUp className="h-6 w-6" aria-hidden="true" />} title="Ainda não há o que comparar"
          description="O preço de cada insumo aparece quando uma nota com valor entra no estoque, e a comparação começa na segunda." />
      ) : (
        <>
          {faixa && (
            <Faixa tom="aviso" titulo={faixa.titulo}>
              <ul className="mt-1 space-y-0.5">
                {faixa.linhas.slice(0, NA_FAIXA).map((l) => (
                  <li key={l.itemId} className="break-words"><b>{l.nome}</b>: {l.texto}</li>
                ))}
                {faixa.linhas.length > NA_FAIXA && <li>E mais {faixa.linhas.length - NA_FAIXA} na lista.</li>}
              </ul>
            </Faixa>
          )}
          {semPrecoNovo && <Faixa tom="neutro" titulo="A Conab não publicou preço novo" texto={semPrecoNovo} />}
          {semMercado && <Faixa tom="info" titulo="Sem o preço público para comparar" texto={semMercado} />}
          <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
          <Filtros>
            <FiltroBusca id="precos-busca" valor={busca} aoMudar={setBusca} placeholder="Insumo ou fornecedor" />
          </Filtros>
          {linhas.length === 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <ListaDados
              legenda="Preço de cada insumo na última nota"
              linhas={linhas}
              chave={(p) => p.itemId}
              nome={(p) => p.nome}
              colunas={[
                { titulo: 'Insumo', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.fornecedor ?? 'Nota sem fornecedor'} /> },
                {
                  titulo: 'Última nota',
                  celula: (p) => (
                    <>
                      <span className="whitespace-nowrap font-mono">{p.ultima.preco}</span>
                      <span className={embaixo}>{p.ultima.de}</span>
                    </>
                  ),
                },
                {
                  titulo: 'Mudou',
                  celula: (p) => (
                    <>
                      {p.mudou.texto}
                      {p.mudou.antes && <span className={embaixo}>Antes, {p.mudou.antes}</span>}
                    </>
                  ),
                },
                {
                  titulo: 'No mercado',
                  celula: (p) => (
                    <>
                      {p.mercado.texto}
                      {p.mercado.de && <span className={`${embaixo} break-words`}>{p.mercado.de}</span>}
                    </>
                  ),
                },
                {
                  titulo: 'Situação',
                  celula: (p) => (
                    <>
                      <span className="inline-flex flex-wrap gap-1">
                        {p.situacoes.map((id) => {
                          const s = situacaoDoPreco(id);
                          return <Selo key={id} tom={s.tom}>{s.rotulo}</Selo>;
                        })}
                      </span>
                      <span className={`mt-0.5 ${embaixo} break-words`}>{p.porQue}</span>
                    </>
                  ),
                },
              ]}
              acoes={(p) => [{ rotulo: 'Abrir', icone: LineChart, aoClicar: aoAbrir, tom: p.aviso ? ('primaria' as const) : undefined }]}
            />
          )}
          {(busca.trim() || sit >= 0) && linhas.length > 0 && (
            <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
          )}
        </>
      )}
    </section>
  );
}
