'use client';

import { FolderOpen } from 'lucide-react';
import { TOM } from '@/lib/dados-da-loja';
import { SITUACOES, type FiltroDaSituacao, type LinhaDaLista, type ListaDoPresidente } from '@/lib/fiscalizacao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { FaixaDe, Linhas, Quadrinho } from '@/components/dados-da-loja/pecas';

// OS PAPÉIS DO FISCAL (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "Prazos"), que só o presidente e o C&O recebem: o que pede a pessoa, os próximos dias e a lista
// no modelo do Estoque. As datas e as frases vêm prontas do servidor, contadas no relógio de cada loja.

const COLUNAS: Coluna<LinhaDaLista>[] = [
  {
    titulo: 'Papel',
    celula: (l) => (
      <NomeComApoio
        nome={l.orgao}
        apoio={
          <>
            <span className="block">
              {l.que} · {l.loja}
            </span>
            {l.assunto && <span className="block">{l.assunto}</span>}
          </>
        }
      />
    ),
  },
  { titulo: 'Chegou em', celula: (l) => l.chegou ?? <span className={texto2}>Falta dizer</span> },
  { titulo: 'Último dia', celula: (l) => l.ultimo },
  { titulo: 'Dia seguro', celula: (l) => l.seguro ?? <span className={texto2}>Não tem</span> },
  {
    titulo: 'Situação',
    celula: (l) => (
      <span className="block min-w-0">
        <Selo tom={TOM[l.tom]} quebrar>
          {l.nome}
        </Selo>
        {l.nota && <span className={`mt-1 block break-words text-xs ${texto2}`}>{l.nota}</span>}
      </span>
    ),
  },
];

export function PapeisDoFiscal({ d, situacao, filtros, aoEscolher, aoLimpar, aoAbrir, aoVerAPasta }: {
  d: ListaDoPresidente;
  situacao: FiltroDaSituacao;
  filtros: React.ReactNode;
  aoEscolher: (s: FiltroDaSituacao) => void;
  aoLimpar: () => void;
  aoAbrir: (id: string) => void;
  aoVerAPasta: (id: string) => void;
}) {
  // A situação sem nenhum papel some do filtro, menos a que está escolhida.
  const situacoes = SITUACOES.filter((s) => d.contagem[s.v] > 0 || s.v === situacao);
  return (
    <div className="space-y-5">
      {d.faixa && <FaixaDe faixa={d.faixa} />}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Quadrinho id="fiscal-pede" titulo="O que pede você" vazio={d.pede.length ? null : 'Nada espera você agora.'}>
          <Linhas
            itens={d.pede.map((p, i) => ({
              chave: p.id,
              titulo: p.titulo,
              texto: p.texto,
              lado: (
                <Button
                  type="button"
                  size="sm"
                  variant={i ? 'outline' : 'default'}
                  aria-label={`${p.pasta === 'mandar' ? 'Ver a pasta' : 'Ver o papel'}: ${p.titulo}`}
                  onClick={() => (p.pasta === 'mandar' ? aoVerAPasta(p.id) : aoAbrir(p.id))}
                >
                  {p.pasta === 'mandar' ? 'Ver a pasta' : 'Ver'}
                </Button>
              ),
            }))}
          />
        </Quadrinho>
        <Quadrinho id="fiscal-dias" titulo="Os próximos dias" vazio={d.proximos.length ? null : 'Nenhum prazo pela frente.'}>
          <Linhas itens={d.proximos.map((x) => ({ chave: `${x.id}-${x.qual}`, titulo: x.quando, texto: x.texto, lado: <Selo tom={TOM[x.tom]}>{x.qual}</Selo> }))} />
        </Quadrinho>
      </div>

      <section className="space-y-3" aria-labelledby="fiscal-papeis">
        <TituloLista id="fiscal-papeis" titulo="Papéis do fiscal" total={d.contagem.todos} mostrando={d.total} um="papel" varios="papéis" />
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: d.contagem.todos }}
          opcoes={situacoes.map((s) => ({ rotulo: s.rotulo, n: d.contagem[s.v], tom: s.tom }))}
          valor={situacoes.findIndex((s) => s.v === situacao)}
          aoMudar={(i) => aoEscolher(i < 0 ? 'todos' : situacoes[i].v)}
        />
        {filtros}
        {d.itens.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhum papel com esse filtro</b>
            Mude a busca, a loja ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<LinhaDaLista>
            legenda="Papéis do fiscal, com o último dia e o dia seguro"
            linhas={d.itens}
            chave={(l) => l.id}
            nome={(l) => `${l.orgao}, ${l.loja}`}
            colunas={COLUNAS}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (l) => aoAbrir(l.id), tom: 'primaria' }]}
          />
        )}
      </section>
    </div>
  );
}
