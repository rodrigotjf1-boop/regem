'use client';

import { api } from '@/lib/api';
import { ListaDados, Selo, texto2, type Coluna } from '@/components/ui/lista';
import { Indicadores } from '@/components/relatorios/pecas';
import { useLeitura } from '@/components/relatorios/leitura';
import { AvisoSemValores, Bloco, BotaoCsv, Parte, SemDados } from '@/components/relatorios/bloco';
import { plural, rs, type PropsDaAba } from '@/components/relatorios/formatos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ABA CONFERÊNCIA DE VALORES — `/relatorios/conferencia-valores`: decompõe o pedido em quem bancou
// o quê, por canal. Lê só as colunas separadas por origem (mig 241).
// Sem "Ver valores em R$" (REL-R1-04): o servidor já manda os valores anulados; a tela mostra e
// exporta só as quantidades — pedidos por canal, a cobertura e quantas vezes cada taxa apareceu —,
// como as outras abas, sem as colunas de valor (nem de traços).

const valor = { classe: 'whitespace-nowrap font-mono' };
/** A coluna em R$ só para quem vê valores (o mesmo jeito da aba do canal). */
const dinheiro = (verFin: boolean, titulo: string, celula: Coluna<any>['celula']): Coluna<any>[] => (verFin ? [{ titulo, celula, ...valor }] : []);

export function AbaConferencia({ inicio, fim, todas, chave, versao, verFin, acompanhar }: PropsDaAba) {
  const conferencia = useLeitura<any>(() => api.relatorioConferencia(inicio, fim, todas), chave, true, versao, acompanhar);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-xl font-bold">Conferência de valores</h2>
        <p className={`text-sm ${texto2}`}>quem bancou cada desconto e o que entra no faturamento</p>
      </div>
      {!verFin && <AvisoSemValores />}

      <Parte leitura={conferencia} oQue="a conferência de valores">
        {(c) => {
          const canais: any[] = c.porCanal ?? [];
          const taxas: any[] = c.taxasPorTipo ?? [];
          const t = c.total ?? {};
          if (!canais.length)
            return (
              <SemDados>
                Nenhum pedido com valores detalhados neste período. Os valores separados por origem existem a partir de setembro de 2026.
                {c.cobertura?.pedidos > 0 && ` Há ${plural(c.cobertura.pedidos, 'pedido', 'pedidos')} no período sem esse detalhe.`}
              </SemDados>
            );
          return (
            <div className="space-y-5">
              <Indicadores
                itens={[
                  verFin && { rotulo: 'Faturamento', valor: rs(t.faturamento), apoio: 'produtos + serviços da loja' },
                  verFin && { rotulo: 'Você bancou em desconto', valor: rs(t.descontoLoja), apoio: 'sai do seu bolso' },
                  verFin && { rotulo: 'Marketplace bancou', valor: rs(t.descontoMarketplace), apoio: 'volta no repasse — confira no extrato' },
                  verFin
                    ? { rotulo: 'Cliente pagou', valor: rs(t.clientePagou), apoio: plural(t.pedidos, 'pedido', 'pedidos') }
                    : { rotulo: 'Pedidos', valor: t.pedidos ?? 0, apoio: 'com o valor separado por origem' },
                ]}
              />
              {c.cobertura && c.cobertura.pct < 100 && (
                <p className="rounded-md border-l-4 border-l-warn bg-warn/10 px-3 py-2 text-sm" role="status">
                  {c.cobertura.detalhados} de {plural(c.cobertura.pedidos, 'pedido', 'pedidos')} do período têm o valor separado por origem ({c.cobertura.pct}%). Os outros entram pelo valor total, sem separar quem bancou o desconto.
                </p>
              )}

              <Bloco
                id="conf-canal-titulo"
                titulo="Por canal"
                acoes={<BotaoCsv nome="conferencia-valores" linhas={verFin ? canais : canais.map((x) => ({ canal: x.canal, pedidos: x.pedidos }))} />}
              >
                <ListaDados
                  legenda="Conferência de valores por canal"
                  linhas={canais}
                  chave={(x) => String(x.canal)}
                  nome={(x) => String(x.canal)}
                  colunas={[
                    { titulo: 'Canal', celula: (x) => <span className="break-words font-bold capitalize">{x.canal}</span> },
                    { titulo: 'Pedidos', celula: (x) => x.pedidos, classe: 'font-mono' },
                    ...dinheiro(verFin, 'Venda bruta', (x) => rs(x.venda_bruta)),
                    ...dinheiro(verFin, 'Você bancou', (x) => rs(x.desconto_loja)),
                    ...dinheiro(verFin, 'Eles bancaram', (x) => rs(x.desconto_marketplace)),
                    ...dinheiro(verFin, 'Entrega (sua)', (x) => rs(x.taxa_entrega_loja)),
                    ...dinheiro(verFin, 'Taxas de serviço', (x) => rs(x.taxas_servico)),
                    ...dinheiro(verFin, 'Gorjeta', (x) => rs(x.gorjeta)),
                    ...dinheiro(verFin, 'Faturamento', (x) => <b>{rs(x.faturamento)}</b>),
                    ...dinheiro(verFin, 'Cliente pagou', (x) => rs(x.cliente_pagou)),
                  ]}
                />
              </Bloco>

              <details className="rounded-md border border-border bg-card px-4 py-2 text-sm">
                <summary className="inline-flex min-h-10 cursor-pointer items-center font-bold">Como ler estes números</summary>
                <div className={`space-y-2 pb-2 ${texto2}`}>
                  <p>
                    <b className="text-foreground">Faturamento</b> = venda de produtos (já descontado o que <b>você</b> bancou) + taxa de entrega quando a logística é sua + taxas de serviço. Desconto bancado pelo marketplace <b>não reduz</b> o faturamento: o cliente pagou menos, mas você recebe cheio.
                  </p>
                  <p>
                    <b className="text-foreground">Eles bancaram</b> é o que deve voltar no repasse do período — compare com o extrato da plataforma. A comissão contratual não entra aqui: ela está no extrato deles.
                  </p>
                  {verFin && Number(t.gorjeta) > 0 && (
                    <p>
                      <b className="text-foreground">Gorjeta ({rs(t.gorjeta)})</b> fica fora do faturamento — é repasse ao funcionário, não receita da loja.
                    </p>
                  )}
                  {verFin && Number(t.taxaEntregaTerceiro) > 0 && (
                    <p>{rs(t.taxaEntregaTerceiro)} de entrega foram por logística do marketplace — não é receita sua e por isso ficam fora do faturamento.</p>
                  )}
                  {verFin && Number(t.descontoLojaFrete) > 0 && (
                    <p>
                      <b className="text-foreground">{rs(t.descontoLojaFrete)} de desconto na entrega</b> você bancou, mas ele <b>não</b> reduz o faturamento de novo: a taxa de entrega já chega com o desconto aplicado.
                    </p>
                  )}
                </div>
              </details>

              {/* Que taxas estão sendo contadas como serviço da loja, pelo código CRU do canal. */}
              {taxas.length > 0 && (
                <Bloco
                  id="conf-taxas-titulo"
                  titulo="Taxas cobradas no pedido, por tipo"
                  apoio="serviço da loja entra no faturamento; gorjeta e taxa da plataforma ficam fora"
                  acoes={<BotaoCsv nome="taxas-por-tipo" linhas={taxas.map((x) => ({ canal: x.canal, taxa: x.rotulo, código: x.tipo, pedidos: x.ocorrencias, ...(verFin ? { valor: x.valor } : {}), 'entra no faturamento': x.ehGorjeta ? 'não — gorjeta' : x.ehDaPlataforma ? 'não — da plataforma' : 'sim — serviço' }))} />}
                >
                  <ListaDados
                    legenda="Taxas extras por tipo e canal"
                    linhas={taxas}
                    chave={(x) => `${x.canal}-${x.tipo}-${x.ehDaPlataforma ? 'plataforma' : 'loja'}`}
                    nome={(x) => String(x.rotulo)}
                    colunas={[
                      { titulo: 'Taxa', celula: (x) => <span className="break-words font-bold">{x.rotulo}</span> },
                      { titulo: 'Canal', celula: (x) => <span className="capitalize">{x.canal}</span> },
                      { titulo: 'Código do canal', celula: (x) => <span className={`break-all font-mono text-xs ${texto2}`}>{x.tipo}</span> },
                      { titulo: 'Pedidos', celula: (x) => x.ocorrencias, classe: 'font-mono' },
                      ...dinheiro(verFin, 'Valor', (x) => rs(x.valor)),
                      {
                        titulo: 'Entra no faturamento?',
                        celula: (x) =>
                          x.ehGorjeta ? <Selo>não — gorjeta</Selo> : x.ehDaPlataforma ? <Selo>não — da plataforma</Selo> : <Selo tom="ok">sim — serviço</Selo>,
                      },
                    ]}
                  />
                </Bloco>
              )}
            </div>
          );
        }}
      </Parte>
    </div>
  );
}
