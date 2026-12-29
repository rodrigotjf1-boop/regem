'use client';

import { useState } from 'react';
import { Tag } from 'lucide-react';
import { api, handleApiError } from '@/lib/api';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { apoioDaSangria, retiradasEm, type Sangria, type SangriasDoPeriodo, type SomaDeSangrias, type TipoDeSangria } from '@/lib/sangrias';
import { Button } from '@/components/ui/button';
import { brl, FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, Vazio, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { useEscopoDeLoja } from '@/components/relatorios/escopo';
import { useLeitura } from '@/components/relatorios/leitura';
import { AvisoDeAtualizacao, ErroDeLeitura, Indicadores } from '@/components/relatorios/pecas';
import { BarraPeriodo, usePeriodo } from '@/components/relatorios/periodo';
import { DizerOTipo } from './dizer-o-tipo';

const SITUACOES: Situacao<Sangria>[] = [
  { rotulo: 'Gastos', filtro: (l) => l.situacao === 'gasto' },
  { rotulo: 'Guardado', filtro: (l) => l.situacao === 'guardado' },
  { rotulo: 'Sem tipo', filtro: (l) => l.situacao === 'sem_tipo', tom: 'aviso' },
];
const ID_TITULO = 'sangrias-titulo';

/** O valor, ou "—" para o perfil que não vê reais. */
const valor = (centavos: number | null) => (centavos === null ? '—' : brl(centavos / 100));

/** O que saiu do caixa no período (protótipo, aba "Sangrias e gastos"): por grupo e por tipo, e depois cada retirada. */
export function GastosPeloCaixa({ tipos, aoVerTipos }: { tipos: TipoDeSangria[] | null; aoVerTipos: () => void }) {
  const periodo = usePeriodo('mes');
  const loja = useEscopoDeLoja();
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null);
  const [vez, setVez] = useState(0);
  const { de, ate, pronto } = periodo;
  const leitura = useLeitura<SangriasDoPeriodo>(() => api.sangrias(de, ate, loja.total), pronto ? `${de}|${ate}|${loja.total ? 'todas' : 'uma'}` : '', pronto, vez, {
    comecou: () => undefined,
    terminou: (certo) => certo && setAtualizadoEm(new Date()),
  });
  const [situacao, setSituacao] = useState(-1);
  const [busca, setBusca] = useState('');
  /** O tipo tocado nos grupos: a lista fica só com ele. */
  const [soTipo, setSoTipo] = useState<{ id: string | null; nome: string } | null>(null);
  const [dizendo, setDizendo] = useState<Sangria | null>(null);

  const atualizar = () => setVez((v) => v + 1);
  const d = leitura.dados;
  const linhas = d?.linhas ?? [];
  const b = semAcento(busca);
  const base = linhas.filter(
    (l) => (!soTipo || (l.situacao === 'gasto' && l.tipoId === soTipo.id)) && (!b || semAcento([l.tipo, l.grupo, l.texto, l.quem, l.caixa, l.loja].join(' ')).includes(b)),
  );
  const visiveis = situacao < 0 ? base : base.filter(SITUACOES[situacao].filtro);
  const limpar = () => {
    setSituacao(-1);
    setBusca('');
    setSoTipo(null);
  };
  const verSo = (t: { tipoId: string | null; nome: string }) => {
    limpar();
    setSoTipo(soTipo && soTipo.id === t.tipoId ? null : { id: t.tipoId, nome: t.nome });
  };
  // A soma sem valor (perfil sem "Ver valores em R$") mostra a quantidade no lugar do número.
  const medida = (rotulo: string, s: SomaDeSangrias, depois = '') => ({
    rotulo,
    valor: s.centavos === null ? retiradasEm(s.n) : valor(s.centavos),
    apoio: [s.centavos === null ? null : retiradasEm(s.n), depois].filter(Boolean).join('. ') || undefined,
  });

  return (
    <div className="space-y-4">
      <BarraPeriodo periodo={periodo} escopo={loja.texto} total={loja.opcao} atualizadoEm={atualizadoEm} carregando={leitura.carregando} aoAtualizar={atualizar} />
      {leitura.semAcesso ? (
        <ErroDeLeitura oQue="as sangrias" motivo="O seu perfil não tem acesso ao Financeiro." aoTentar={leitura.recarregar} />
      ) : leitura.erro ? (
        <ErroDeLeitura oQue="as sangrias" motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
      ) : !d ? (
        pronto && <SkeletonList rows={4} />
      ) : (
        <>
          {leitura.falhaAoAtualizar && <AvisoDeAtualizacao oQue="as sangrias" motivo={leitura.falhaAoAtualizar} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />}
          {linhas.length === 0 ? (
            <Vazio>
              <div className="space-y-3">
                <p className="font-semibold text-foreground">Nenhuma sangria neste período</p>
                <p>Escolha outro período, ou cadastre os tipos para a próxima.</p>
                <Button type="button" variant="outline" onClick={aoVerTipos}>Ver os tipos de sangria</Button>
              </div>
            </Vazio>
          ) : (
            <>
              <Indicadores
                itens={[
                  medida('Gastos pelo caixa', d.gastos),
                  medida('Guardado', d.guardado),
                  medida('Sem tipo', d.semTipo, d.semTipo.n ? 'Fora do resultado do mês até você dizer o tipo' : ''),
                ]}
              />
              {d.grupos.length > 0 && (
                <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(240px,1fr))]" aria-label="Gastos por grupo">
                  {d.grupos.map((g) => (
                    <li key={g.grupo} data-grupo={g.grupo} className="min-w-0 rounded-md border border-border bg-card p-3">
                      <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 font-display font-bold">
                        <span className="min-w-0 break-words">{g.grupo}</span>
                        <span className="whitespace-nowrap font-mono">{g.centavos === null ? retiradasEm(g.n) : valor(g.centavos)}</span>
                      </h3>
                      <ul className="mt-2 space-y-1">
                        {g.tipos.map((t) => {
                          const ligado = soTipo?.id === t.tipoId && soTipo.nome === t.nome;
                          return (
                            <li key={t.tipoId ?? 'pagar-entregador'}>
                              <button
                                type="button"
                                aria-pressed={ligado}
                                onClick={() => verSo(t)}
                                className={`flex min-h-10 w-full flex-wrap items-center justify-between gap-x-3 rounded-md border px-2.5 py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${ligado ? 'border-foreground bg-secondary font-semibold' : 'border-transparent hover:bg-secondary'}`}
                              >
                                <span className="min-w-0 break-words">{t.nome}</span>
                                <span className="whitespace-nowrap font-mono">{t.centavos === null ? t.n : `${valor(t.centavos)} · ${t.n}`}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
              <section className="space-y-3" aria-labelledby={ID_TITULO}>
                <TituloLista id={ID_TITULO} titulo="Cada retirada" total={linhas.length} mostrando={visiveis.length} um="retirada" varios="retiradas" extra={soTipo ? `só ${soTipo.nome}` : undefined}>
                  {soTipo && <Button type="button" variant="outline" size="sm" onClick={() => setSoTipo(null)}>Ver todos os tipos</Button>}
                </TituloLista>
                <Situacoes base={base} opcoes={SITUACOES} valor={situacao} aoMudar={setSituacao} />
                <Filtros>
                  <FiltroBusca id="sangrias-busca" valor={busca} aoMudar={setBusca} placeholder="Tipo, quem retirou ou o que escreveu" />
                </Filtros>
                {visiveis.length === 0 ? (
                  <Vazio aoLimpar={limpar} />
                ) : (
                  <ListaDados
                    legenda="Retiradas do caixa no período"
                    linhas={visiveis}
                    chave={(l) => l.id}
                    nome={(l) => `a retirada de ${dataHoraNaLoja(l.em)}`}
                    colunas={[
                      {
                        titulo: 'Retirada',
                        celula: (l) => (
                          <NomeComApoio
                            nome={<span className="whitespace-nowrap font-mono">{d.verValores ? valor(l.centavos) : dataHoraNaLoja(l.em)}</span>}
                            apoio={[d.verValores ? dataHoraNaLoja(l.em) : null, l.caixa, loja.total ? l.loja : null].filter(Boolean).join(' · ')}
                          />
                        ),
                      },
                      {
                        titulo: 'Para quê',
                        inteira: true,
                        celula: (l) => (
                          <>
                            {l.situacao === 'sem_tipo' ? <Selo tom="aviso">Sem tipo</Selo> : <span className="break-words font-semibold">{l.tipo}</span>}
                            {apoioDaSangria(l) && <span className={`mt-0.5 block break-words text-xs ${texto2}`}>{apoioDaSangria(l)}</span>}
                          </>
                        ),
                      },
                      { titulo: 'Grupo', celula: (l) => l.grupo ?? '—' },
                      { titulo: 'Quem retirou', celula: (l) => <span className="break-words">{l.quem ?? '—'}</span> },
                    ]}
                    acoes={(l) =>
                      l.corrigivel
                        ? [{ rotulo: l.tipoId ? 'Mudar o tipo' : 'Dizer o tipo', icone: Tag, tom: l.tipoId ? undefined : 'primaria', aoClicar: setDizendo }]
                        : []
                    }
                  />
                )}
                <p className={`text-xs ${texto2}`}>Dizer ou mudar o tipo não mexe no caixa: o valor, a hora e o texto de quem retirou ficam como estão.</p>
              </section>
            </>
          )}
        </>
      )}
      {dizendo && (
        <DizerOTipo
          sangria={dizendo}
          valor={d?.verValores ? valor(dizendo.centavos) : null}
          tipos={tipos}
          voltarPara={ID_TITULO}
          aoVerTipos={aoVerTipos}
          aoFechar={() => setDizendo(null)}
          gravar={async (tipoId) => {
            try {
              await api.dizerTipoDaSangria(dizendo.id, { tipoId, versao: dizendo.versao }, loja.total);
              return '';
            } catch (e) {
              const agora = (e as { details?: { linha?: Sangria } })?.details?.linha;
              if (agora) setDizendo(agora);
              return handleApiError(e, 'Não deu para guardar agora. Tente de novo.');
            } finally {
              atualizar(); // os grupos e os totais são do servidor
            }
          }}
        />
      )}
    </div>
  );
}
