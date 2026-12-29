'use client';

import { useState } from 'react';
import { ClipboardList, PackageCheck } from 'lucide-react';
import { getCategoria, podeVerFinanceiro } from '@/lib/api';
import { reaisDe } from '@/lib/compras-prontas';
import { SITUACOES_DA_DIFERENCA, TOM_DO_SELO, abertaAinda, quantasAbertas, textoDaDiferenca, type DiferencaNaLista, type ListaDeDiferencas } from '@/lib/diferencas-da-entrega';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, dataBr, semAcento, texto2, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import type { Leitura } from '@/components/relatorios/leitura';

// ESTOQUE › RECEBIMENTO › DIFERENÇAS (protótipo `mockups/regem-compras-e-fornecedores.html`, "Chegou diferente"): o que veio a menos, estragado,
// vencendo ou mais caro do que o combinado, até a loja receber o dinheiro ou a mercadoria de volta. Os títulos, as situações e os valores são do
// servidor, que refaz a lista a cada leitura; aqui se procura, se filtra e se abre a gaveta.

export const ID_DAS_DIFERENCAS = 'diferencas-titulo';
const SITUACOES: Situacao<DiferencaNaLista>[] = SITUACOES_DA_DIFERENCA.map(({ id, rotulo, tom }) => ({ rotulo, filtro: (d) => d.situacao === id, tom }));

export function DiferencasSecao({ leitura, aoAbrir }: { leitura: Leitura<ListaDeDiferencas>; aoAbrir: (id: string) => void }) {
  const { dados, erro, semAcesso, carregando, falhaAoAtualizar, recarregar } = leitura;
  const deNovo = (
    <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={recarregar} disabled={carregando}>
      {carregando ? 'Tentando…' : 'Tentar de novo'}
    </Button>
  );
  if (semAcesso)
    return <EmptyState icon={<PackageCheck className="h-6 w-6" aria-hidden="true" />} title="As diferenças aparecem para quem vê o estoque" description="Peça a permissão a quem cuida dos perfis." />;
  if (!dados)
    return erro ? (
      <Faixa tom="critico" alerta titulo="Não consegui carregar as diferenças agora." texto={`O recebimento continua guardado. ${erro}`}>{deNovo}</Faixa>
    ) : (
      <div aria-busy="true">
        <p className="sr-only" role="status">Carregando as diferenças…</p>
        <SkeletonList rows={5} />
      </div>
    );
  return (
    <>
      {falhaAoAtualizar && (
        <div className="mb-3">
          <Faixa tom="aviso" alerta titulo="Não consegui atualizar as diferenças." texto={`${falhaAoAtualizar} Aparecem as da última leitura.`}>{deNovo}</Faixa>
        </div>
      )}
      <AsDiferencas lista={dados} aoAbrir={aoAbrir} />
    </>
  );
}

function AsDiferencas({ lista, aoAbrir }: { lista: ListaDeDiferencas; aoAbrir: (id: string) => void }) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const { itens, faixa, vazio } = lista;
  const b = semAcento(busca);
  const base = itens.filter((d) => !b || semAcento(textoDaDiferenca(d)).includes(b));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!busca.trim() || sit >= 0;
  const limpar = () => { setBusca(''); setSit(-1); };
  const abertas = quantasAbertas(itens);
  const variasLojas = new Set(itens.map((d) => d.loja.id)).size > 1;
  const nada = <EmptyState icon={<PackageCheck className="h-6 w-6" aria-hidden="true" />} title="Nenhuma diferença aberta" description={vazio ?? 'O que chegar diferente do pedido ou da nota aparece aqui.'} />;

  return (
    <section className="space-y-3" aria-labelledby={ID_DAS_DIFERENCAS}>
      <TituloLista id={ID_DAS_DIFERENCAS} titulo="Diferenças" total={itens.length} mostrando={linhas.length} um="diferença" varios="diferenças" extra={itens.length ? `${abertas} em aberto` : undefined} />
      {faixa && <Faixa tom="aviso" titulo={faixa.titulo} texto={faixa.texto} />}
      {!abertas && nada}
      {itens.length > 0 && (
        <>
          <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
          <Filtros>
            <FiltroBusca id="diferencas-busca" valor={busca} aoMudar={setBusca} placeholder="Fornecedor ou produto" />
          </Filtros>
          {linhas.length === 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <ListaDados
              legenda="O que chegou diferente do pedido ou da nota"
              linhas={linhas}
              chave={(d) => d.id}
              nome={(d) => `${d.titulo}, ${d.produto}`}
              colunas={[
                { titulo: 'Fornecedor', celula: (d) => <NomeComApoio nome={d.fornecedor ?? 'Sem fornecedor'} apoio={[dataBr(d.dia), variasLojas ? d.loja.nome : ''].filter(Boolean).join(' · ')} /> },
                { titulo: 'O que houve', celula: (d) => <NomeComApoio nome={d.titulo} apoio={d.produto} /> },
                {
                  titulo: 'Situação',
                  celula: (d) => (
                    <>
                      <Selo tom={TOM_DO_SELO[d.tom]} quebrar>{d.selo}</Selo>
                      <span className={`mt-0.5 block break-words text-xs ${texto2}`}>{d.sub}</span>
                    </>
                  ),
                },
                // Quem não vê valores não ganha uma coluna vazia.
                ...(podeVerFinanceiro()
                  ? [{ titulo: 'Valor', celula: (d: DiferencaNaLista) => <span className="whitespace-nowrap font-mono">{d.valorCentavos !== null ? reaisDe(d.valorCentavos) : abertaAinda(d) ? 'Falta dizer' : 'Sem valor'}</span> }]
                  : []),
              ]}
              acoes={(d) => [{ rotulo: 'Abrir', icone: ClipboardList, aoClicar: (x: DiferencaNaLista) => aoAbrir(x.id), tom: abertaAinda(d) ? ('primaria' as const) : undefined }]}
            />
          )}
          {filtrando && linhas.length > 0 && (
            <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
          )}
        </>
      )}
      {abertas > 0 && getCategoria() !== 'presidente' && (
        <p className={`break-words text-sm ${texto2}`}>Você confere, junta a prova e deixa a cobrança escrita. Quem manda é o presidente: ela leva valor.</p>
      )}
    </section>
  );
}
