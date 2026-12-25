'use client';

import { FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, NomeComApoio, Selo, brl, texto2 } from '@/components/ui/lista';
import { TOM_DA_SITUACAO, type Conferencia, type ItemDaLista } from '@/lib/conferencia-fiscal';
import { DePara } from './de-para';

/** Os produtos da situação escolhida: tabela no largo, cartões no estreito, por páginas do servidor. */
export function ListaDaConferencia({ dados, aoAbrir, aoLimpar, aoMudarPagina }: {
  dados: Conferencia;
  aoAbrir: (i: ItemDaLista) => void;
  aoLimpar: () => void;
  aoMudarPagina: (pagina: number) => void;
}) {
  if (!dados.itens.length)
    return (
      <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
        <b className="text-foreground">Nenhum produto nesta situação</b>
        Mude a situação, a busca ou o filtro.
        <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
          Limpar os filtros
        </Button>
      </Card>
    );
  return (
    <div className="space-y-3">
      <ListaDados<ItemDaLista>
        legenda="Produtos a conferir"
        linhas={dados.itens}
        chave={(i) => i.id}
        nome={(i) => i.nome}
        colunas={[
          { titulo: 'Produto', celula: (i) => <NomeComApoio nome={i.nome} apoio={i.categoria} /> },
          { titulo: 'Situação', celula: (i) => <Situacao i={i} /> },
          {
            titulo: 'Hoje → proposto',
            inteira: true,
            celula: (i) => (
              <>
                {i.mudancas.length ? <DePara mudancas={i.mudancas} /> : '—'}
                {i.motivo && <span className={`block break-words text-xs ${texto2}`}>{i.motivo}</span>}
              </>
            ),
          },
          ...(dados.venda
            ? [{ titulo: `Vendeu ${dados.venda.texto}`, celula: (i: ItemDaLista) => <span className="font-mono">{brl((i.vendeuNoMes ?? 0) / 100)}</span> }]
            : []),
        ]}
        acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: aoAbrir, tom: 'primaria' }]}
      />
      {dados.paginas > 1 && (
        <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas dos produtos">
          <span className={texto2}>
            Página {dados.pagina} de {dados.paginas}
          </span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={dados.pagina <= 1} onClick={() => aoMudarPagina(dados.pagina - 1)}>
              Anterior
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={dados.pagina >= dados.paginas} onClick={() => aoMudarPagina(dados.pagina + 1)}>
              Próxima
            </Button>
          </span>
        </nav>
      )}
    </div>
  );
}

/** O que trava a nota continua dizendo isso mesmo depois de ir ao contador: o andamento aparece embaixo. */
function Situacao({ i }: { i: ItemDaLista }) {
  return (
    <span className="block">
      <Selo tom={TOM_DA_SITUACAO[i.situacao]}>{i.rotulo}</Selo>
      {i.situacao === 'trava' && i.andamento !== 'nenhum' && (
        <span className={`mt-1 block text-xs ${texto2}`}>{i.andamento === 'confirmou' ? 'O contador confirmou' : 'Está com o contador'}</span>
      )}
    </span>
  );
}
