'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAdmissao, type ListaDeAdmissoes, type LinhaDaAdmissao, type SituacaoDaLista, type VinculoDaAdmissao } from '@/lib/api-admissao';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { FiltroBusca, Filtros, FiltroSelect, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, semAcento, texto2 } from '@/components/ui/lista';
import { GavetaDaAdmissao } from './gaveta-da-admissao';
import { diaMes, quandoCurto, SITUACOES_DA_LISTA, valorDoVinculo, VINCULO_ROTULO } from './textos';

// PESSOAS › CONTRATAÇÃO › ADMISSÕES — a lista de quem está em admissão (frente 2 da contratação; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Admissão", linhas 2357–2417 e 2619–2623), no modelo do Estoque: o
// título com a contagem, as 4 situações com a quantidade (a contagem vem do servidor), a busca pela pessoa, o vínculo, as
// linhas com "Abrir" e a gaveta. A situação e o vínculo filtram no servidor; a busca, nas linhas que vieram (a lista não é
// paginada). Só a leitura mais nova pinta a tela (V64); a falha nunca vira "ninguém em admissão" (V37).

const SITUACOES: SituacaoDaLista[] = SITUACOES_DA_LISTA.map((s) => s.v);
const contagemVazia = { todas: 0, faltam: 0, prontas: 0, vencido: 0 };

function SeloDaLinha({ l }: { l: LinhaDaAdmissao }) {
  if (l.situacao === 'pronta') return <Selo tom="ok">Pronta</Selo>;
  if (l.linkVencido) return <Selo tom="critico">Link vencido</Selo>;
  return <Selo tom="aviso">Faltam {l.faltam}</Selo>;
}

function Linha({ l, aoAbrir }: { l: LinhaDaAdmissao; aoAbrir: () => void }) {
  const apoio = [
    l.funcao,
    VINCULO_ROTULO[l.vinculo],
    valorDoVinculo(l),
    l.situacao === 'pronta' ? null : `contratada ${quandoCurto(l.contratadaEm)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const andamento =
    l.situacao === 'pronta'
      ? `Pronta para trabalhar desde ${diaMes(l.prontaEm)}`
      : `Faltam ${l.faltam} de ${l.total}${l.proximo ? ` · próximo: ${l.proximo}` : ''}`;
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
      <div className="min-w-0 flex-1 basis-64 text-sm">
        <NomeComApoio nome={l.nome} apoio={apoio}>
          {l.menor18 && <Selo tom="aviso">Menor de 18</Selo>}
        </NomeComApoio>
        <span className={`block text-xs ${texto2}`}>{andamento}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SeloDaLinha l={l} />
        <Button type="button" variant="outline" size="sm" onClick={aoAbrir} aria-label={`Abrir a admissão de ${l.nome}`} id={`admissao-abrir-${l.id}`}>
          Abrir
        </Button>
      </div>
    </li>
  );
}

export function Admissoes() {
  const [situacao, setSituacao] = useState(-1);
  const [vinculo, setVinculo] = useState<VinculoDaAdmissao | ''>('');
  const [busca, setBusca] = useState('');
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [dados, setDados] = useState<ListaDeAdmissoes | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado('carregando');
    void ler(
      () => apiAdmissao.lista(situacao < 0 ? 'todas' : SITUACOES[situacao], vinculo),
      (d) => {
        setDados(d);
        setEstado('ok');
      },
      () => setEstado('erro'),
    );
  }, [ler, situacao, vinculo]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const contagem = dados?.contagem ?? contagemVazia;
  const termo = semAcento(busca.trim());
  const linhas = (dados?.itens ?? []).filter((l) => !termo || semAcento(l.nome).includes(termo));
  const limpar = () => {
    setBusca('');
    setVinculo('');
    setSituacao(-1);
  };

  return (
    <section className="space-y-3" aria-labelledby="admissoes-titulo">
      <TituloLista id="admissoes-titulo" titulo="Admissões" total={contagem.todas} mostrando={estado === 'ok' ? linhas.length : contagem.todas} um="pessoa em admissão" varios="pessoas em admissão" />
      <SituacoesContadas
        todas={{ rotulo: 'Todas', n: contagem.todas }}
        opcoes={[
          { rotulo: 'Faltam itens', n: contagem.faltam, tom: 'aviso' },
          { rotulo: 'Prontas para trabalhar', n: contagem.prontas },
          { rotulo: 'Link vencido', n: contagem.vencido, tom: 'critico' },
        ]}
        valor={situacao}
        aoMudar={setSituacao}
      />
      <Filtros emLinha>
        <FiltroBusca id="admissao-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pela pessoa" />
        <FiltroSelect
          id="admissao-filtro-vinculo"
          rotulo="Vínculo"
          todos="Todos os vínculos"
          opcoes={(Object.keys(VINCULO_ROTULO) as VinculoDaAdmissao[]).map((v) => ({ v, rotulo: VINCULO_ROTULO[v] }))}
          valor={vinculo}
          aoMudar={(v) => setVinculo(v as VinculoDaAdmissao | '')}
        />
      </Filtros>

      {estado === 'carregando' && !dados && <SkeletonList rows={3} />}
      {estado === 'erro' && (
        <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não deu para ler as admissões. Confira a internet e tente de novo.</span>
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {estado !== 'erro' && dados && (
        <>
          {linhas.length > 0 ? (
            <ul className={`m-0 list-none space-y-2 p-0 ${estado === 'carregando' ? 'opacity-60' : ''}`} aria-busy={estado === 'carregando'}>
              {linhas.map((l) => (
                <Linha key={l.id} l={l} aoAbrir={() => setAberta(l.id)} />
              ))}
            </ul>
          ) : estado === 'ok' && (busca.trim() || vinculo) ? (
            <Vazio aoLimpar={limpar} />
          ) : estado === 'ok' && situacao >= 0 && SITUACOES[situacao] === 'vencido' ? (
            <Vazio>
              <span>
                <b className="block text-foreground">Nenhum link vencido</b>
                Quando um link vence sem resposta, a pessoa aparece aqui com &quot;Mandar um link novo&quot;.
              </span>
            </Vazio>
          ) : estado === 'ok' && situacao >= 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : estado === 'ok' ? (
            <Vazio>
              <span>
                <b className="block text-foreground">Ninguém em admissão</b>
                Quando você contratar alguém em Pessoas › Candidatos, a pessoa aparece aqui com a lista do que falta para trabalhar.
              </span>
            </Vazio>
          ) : null}
        </>
      )}

      {aberta && (
        <GavetaDaAdmissao
          id={aberta}
          aoFechar={() => setAberta(null)}
          aoMudar={carregar}
          aoEncerrada={() => {
            setAberta(null);
            carregar();
          }}
        />
      )}
    </section>
  );
}
