'use client';

import { useEffect, useId, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2, type Coluna } from '@/components/ui/lista';
import { apiRecolhidos } from '@/lib/api-seguranca-alimentos';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { SITUACOES_DO_RECOLHIDO, type LinhaDoRecolhido, type RecolhidosNaTela } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { GavetaDoRecolhido } from './gaveta-do-recolhido';
import { AFaixa, AvisoDaLeitura, BOTAO_DA_LINHA, usePorLoja, useToque } from './pecas';

// ESTOQUE › VALIDADES › RECOLHIDOS (protótipo `mockups/regem-seguranca-dos-alimentos.html`, "Quando dá problema"; SA-9 e SA-10): o que a
// Anvisa mandou recolher e a loja comprou. "Nada foi recolhido" só aparece com a lista de hoje lida e comparada: sem isso, a tela diz de
// quando é a última leitura. Uma loja por vez.

const TITULO = 'recolhidos-titulo';
/** Enquanto a lista está sendo lida, que leva perto de um minuto. */
const LENDO_MS = 5_000;

export function Recolhidos({ abrir = '' }: { /** O produto que um aviso abriu. */ abrir?: string }) {
  const campoDaLoja = useId();
  const { estado, d, lojas, lojaId, carregar, trocar, trocarDeLoja } = usePorLoja(apiRecolhidos.lista, 'Não consegui carregar os recolhidos agora.');
  const [situacao, setSituacao] = useState('todos');
  const [aberto, setAberto] = useState<{ id: string; nome: string } | null>(abrir ? { id: abrir, nome: 'Produto recolhido' } : null);
  const lendo = d?.leitura.lendo === true;
  useEffect(() => (lendo ? lerComAbaVisivel(carregar, LENDO_MS) : undefined), [lendo, carregar]);
  const { parado, tocar } = useToque();
  const lerAgora = () =>
    void tocar(
      () => apiRecolhidos.lerAgora(lojaId || undefined),
      (r) => {
        trocar(r.lista);
        toast.success(r.feito);
      },
    );

  return (
    <section className="space-y-4" aria-labelledby={TITULO}>
      {lojas.length > 1 ? (
        <FiltroSelect
          id={campoDaLoja}
          rotulo="Loja"
          opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))}
          valor={lojaId || (d?.loja.id ?? '')}
          aoMudar={(id) => {
            setSituacao('todos');
            setAberto(null);
            trocarDeLoja(id);
          }}
        />
      ) : (
        d && <p className={`break-words text-sm ${texto2}`}>{d.loja.nome}</p>
      )}
      <AvisoDaLeitura estado={estado} lendo="Carregando os recolhidos" tentar={carregar} />
      {d ? (
        <DaLoja d={d} situacao={situacao} aoFiltrar={setSituacao} parado={parado} aoLer={lerAgora} aoAbrir={(r) => setAberto({ id: r.id, nome: r.nome })} />
      ) : (
        <h2 id={TITULO} tabIndex={-1} className="sr-only">
          Recolhidos que a loja comprou
        </h2>
      )}
      {aberto && <GavetaDoRecolhido key={aberto.id} id={aberto.id} nome={aberto.nome} voltarPara={TITULO} aoFechar={() => setAberto(null)} aoMudar={carregar} />}
    </section>
  );
}

function DaLoja({
  d,
  situacao,
  aoFiltrar,
  parado,
  aoLer,
  aoAbrir,
}: {
  d: RecolhidosNaTela;
  situacao: string;
  aoFiltrar: (s: string) => void;
  parado: boolean;
  aoLer: () => void;
  aoAbrir: (r: LinhaDoRecolhido) => void;
}) {
  const opcoes = SITUACOES_DO_RECOLHIDO.map((s) => ({ ...s, quantos: d.itens.filter((i) => i.situacao === s.id).length })).filter((s) => s.quantos > 0);
  // A situação escolhida pode ter ficado sem nenhum depois de uma conferência: a lista volta a mostrar todos.
  const qual = opcoes.findIndex((s) => s.id === situacao);
  const linhas = qual < 0 ? d.itens : d.itens.filter((i) => i.situacao === situacao);
  const colunas: Coluna<LinhaDoRecolhido>[] = [
    { titulo: 'Produto', celula: (r) => <NomeComApoio nome={r.nome} apoio={r.marca} /> },
    { titulo: 'O que a Anvisa disse', celula: (r) => <NomeComApoio nome={r.disse} apoio={r.publicado} />, classe: 'min-w-40' },
    { titulo: 'Na loja', celula: (r) => <NomeComApoio nome={r.naLoja} apoio={r.comprado} />, classe: 'min-w-44' },
    { titulo: 'Situação', celula: (r) => <Selo tom={SITUACOES_DO_RECOLHIDO.find((s) => s.id === r.situacao)?.tom ?? 'neutro'}>{r.situacaoNome}</Selo> },
  ];
  const { leitura } = d;
  return (
    <>
      <TituloLista id={TITULO} titulo="Recolhidos que a loja comprou" total={d.itens.length} mostrando={linhas.length} um="produto" varios="produtos" />
      <p className={`max-w-[75ch] break-words text-sm ${texto2}`}>
        Leio a lista aberta da Anvisa todo dia de manhã e comparo com as compras dos últimos 12 meses, pelo produto e pela marca.
      </p>
      {d.faixa && <AFaixa faixa={d.faixa} />}
      <div className="space-y-2" aria-live="polite" data-leitura={leitura.emDia ? 'em-dia' : 'fora-do-dia'}>
        <AFaixa faixa={{ tom: leitura.tom, titulo: leitura.titulo, texto: leitura.texto }} />
        {leitura.podeTentar && (
          <Button type="button" size="sm" variant="outline" className={BOTAO_DA_LINHA} disabled={parado} onClick={aoLer}>
            {parado ? 'Lendo…' : 'Tentar de novo'}
          </Button>
        )}
      </div>
      {d.itens.length > 0 && (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: d.itens.length }}
            opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: s.quantos, ...(s.tom === 'critico' || s.tom === 'aviso' ? { tom: s.tom } : {}) }))}
            valor={qual}
            aoMudar={(i) => aoFiltrar(i < 0 ? 'todos' : opcoes[i].id)}
          />
          <ListaDados
            legenda="Produtos recolhidos pela Anvisa que a loja comprou"
            linhas={linhas}
            chave={(r) => r.id}
            nome={(r) => r.nome}
            colunas={colunas}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: aoAbrir }]}
          />
        </>
      )}
    </>
  );
}
