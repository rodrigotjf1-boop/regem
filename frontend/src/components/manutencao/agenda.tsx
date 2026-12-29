'use client';

import { useState } from 'react';
import { CalendarClock, FolderOpen } from 'lucide-react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { OQuePedeVoce, temOQuePede, useOQuePede, type DaNuvemQuePede } from '@/components/manutencao-nuvem/pede';
import { apiManutencao } from '@/lib/api-manutencao';
import { TOM_NA_TELA, type ServicoNaLista, type SituacaoDoServico, type TelaDaAgenda } from '@/lib/manutencao';
import { Carregando, Cartao, DE_NOVO_MS, nomeDaLinha, useTela } from './pecas';

// TAREFAS › MANUTENÇÃO › AGENDA (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Agenda"): o que está atrasado, o que pede
// você, o que é de todo dia e a lista de tudo o que tem data, com a origem de cada prazo.

/** O que uma lista, uma gaveta ou "O que pede você" manda abrir. Do caso da luz em diante, só existe na nuvem (`components/manutencao-nuvem/`). */
export type OQueAbre =
  | { que: 'servico' | 'aparelho' | 'caso'; id: string; nome: string }
  /** `mandar`: as empresas que acabaram de entrar no pedido: a gaveta já abre na conferência da mensagem. */
  | { que: 'orcamento'; id: string; nome: string; mandar?: readonly string[] }
  | { que: 'pedir-orcamento'; de: 'servico' | 'aparelho'; id: string; nome: string }
  /** `id` = o aparelho que não ligou de novo. */
  | { que: 'caso-novo'; id: string; nome: string; quedaId?: string }
  | { que: 'queda' | 'aparelho-novo' };
interface Acoes {
  aoAbrir: (o: OQueAbre) => void;
  aoIncluir: () => void;
  aoFotografar: () => void;
}

export function Agenda({ vez, ...acoes }: { vez: number } & Acoes) {
  const { l, carregar } = useTela(apiManutencao.agenda, vez, 'Não consegui carregar a agenda agora. Nenhuma data foi mudada.', DE_NOVO_MS);
  const nuvem = useOQuePede(vez);
  if (l.tipo === 'lendo') return <Carregando texto="Carregando a agenda…" />;
  if (l.tipo === 'erro')
    return (
      <div className="space-y-5">
        <Card className="p-4">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
        {/* A queda de luz tem prazo de um dia: não some porque a agenda não veio. */}
        {nuvem.itens.length > 0 && <OQuePedeVoce nuvem={nuvem} aoAbrir={acoes.aoAbrir} />}
      </div>
    );
  return (
    <div className="space-y-5">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {l.v.primeiraVez ? (
        <>
          <OQuePedeVoce nuvem={nuvem} aoAbrir={acoes.aoAbrir} />
          <PrimeiraVez podeMudar={l.v.podeMudar} {...acoes} />
        </>
      ) : (
        <ComItens d={l.v} nuvem={nuvem} {...acoes} />
      )}
    </div>
  );
}

function PrimeiraVez({ podeMudar, aoIncluir, aoFotografar }: { podeMudar: boolean } & Acoes) {
  return (
    <EmptyState
      icon={<CalendarClock className="h-6 w-6" aria-hidden="true" />}
      title="Nenhum aparelho cadastrado ainda"
      description="Comece pelas geladeiras: uma foto da etiqueta de cada uma basta. Eu leio, você confere, e a agenda nasce com o prazo do manual."
      action={
        podeMudar ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={aoFotografar}>
              Fotografar a primeira
            </Button>
            <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={aoIncluir}>
              ＋ Nova manutenção
            </Button>
          </div>
        ) : (
          <p className="text-sm">Quem cadastra é o gerente da loja ou o presidente.</p>
        )
      }
    />
  );
}

function ComItens({ d, nuvem, aoAbrir, aoIncluir }: { d: TelaDaAgenda; nuvem: DaNuvemQuePede } & Acoes) {
  return (
    <>
      {d.faixa && (
        <Faixa tom={TOM_NA_TELA[d.faixa.tom]} titulo={d.faixa.titulo}>
          {d.faixa.texto}
        </Faixa>
      )}
      {(temOQuePede(d.pede, nuvem) || d.todoDia.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <OQuePedeVoce agenda={d.pede} mais={d.mais} nuvem={nuvem} aoAbrir={aoAbrir} />
          {d.todoDia.length > 0 && (
            <Cartao titulo="Todo dia, em Tarefas">
              <ul className="divide-y divide-border">
                {d.todoDia.map((x) => (
                  <li key={x.chave} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-1 basis-60">
                      <b className="block break-words">{x.nome}</b>
                      <span className={`block break-words ${texto2}`}>{[x.loja, x.texto].filter(Boolean).join(' · ')}</span>
                    </span>
                    <Selo tom={TOM_NA_TELA[x.tom]}>{x.nomeDaSituacao}</Selo>
                  </li>
                ))}
              </ul>
              <p className={`text-sm ${texto2}`}>Quem faz é a equipe do turno, em Tarefas. Aqui só aparece se foi feito.</p>
            </Cartao>
          )}
        </div>
      )}
      <Lista d={d} aoAbrir={aoAbrir} aoIncluir={aoIncluir} />
      {d.foraDaAgenda.length > 0 && (
        <Cartao titulo="Fora da agenda">
          <ul className="divide-y divide-border">
            {d.foraDaAgenda.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
                <span className="min-w-0 flex-1 basis-60">
                  <b className="block break-words">{s.nome}</b>
                  <span className={`block break-words ${texto2}`}>{[s.que, s.loja].filter(Boolean).join(' · ')}</span>
                </span>
                <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${nomeDaLinha(s.nome, s.que, s.loja)}`} onClick={() => aoAbrir({ que: 'servico', id: s.id, nome: s.nome })}>
                  Abrir
                </Button>
              </li>
            ))}
          </ul>
          <p className={`break-words text-sm ${texto2}`}>Ninguém é avisado destas. Abra para ver o que foi anotado, ou para trazer de volta.</p>
        </Cartao>
      )}
    </>
  );
}

const colunas: Coluna<ServicoNaLista>[] = [
  { titulo: 'O que', classe: 'min-w-56', celula: (s) => <NomeComApoio nome={s.nome} apoio={[s.que, s.loja].filter(Boolean).join(' · ')} /> },
  {
    titulo: 'De quanto em quanto tempo',
    classe: 'min-w-56',
    inteira: true,
    celula: (s) => (
      <>
        {s.cada}
        <span className={`block break-words text-xs ${texto2}`}>{s.origem}</span>
      </>
    ),
  },
  {
    titulo: 'Próxima',
    classe: 'min-w-40',
    celula: (s) => (
      <>
        <b className={s.proxima ? 'font-mono' : undefined}>{s.proxima ?? 'Sem data'}</b>
        <span className={`block break-words text-xs ${texto2}`}>{s.ultima}</span>
      </>
    ),
  },
  {
    titulo: 'Situação',
    classe: 'min-w-40',
    celula: (s) => (
      <>
        <Selo tom={TOM_NA_TELA[s.tom]}>{s.nomeDaSituacao}</Selo>
        <span className={`mt-0.5 block text-xs ${texto2}`}>{s.detalhe}</span>
      </>
    ),
  },
];
const COR_DO_FILTRO: Partial<Record<SituacaoDoServico, 'aviso' | 'critico'>> = { atrasada: 'critico', hora: 'aviso' };

function Lista({ d, aoAbrir, aoIncluir }: { d: TelaDaAgenda } & Pick<Acoes, 'aoAbrir' | 'aoIncluir'>) {
  const [situacao, setSituacao] = useState<SituacaoDoServico | null>(null);
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState('');
  const procura = semAcento(busca);
  // A loja escolhida pode ter saído da lista depois de uma releitura.
  const daLoja = d.lojas.some((x) => x.id === loja) ? loja : '';
  const base = d.servicos.filter((s) => (!daLoja || s.lojaId === daLoja) && (!procura || semAcento(nomeDaLinha(s.nome, s.que, s.loja)).includes(procura)));
  const quantos = (id: SituacaoDoServico) => base.filter((s) => s.situacao === id).length;
  // A situação vazia não ocupa lugar, a não ser a que a pessoa escolheu.
  const opcoes = d.filtros.filter((f) => quantos(f.id) > 0 || f.id === situacao);
  const linhas = situacao ? base.filter((s) => s.situacao === situacao) : base;
  return (
    <section aria-labelledby="agenda-titulo" className="space-y-3">
      <TituloLista id="agenda-titulo" titulo="O que tem data" total={d.servicos.length} mostrando={linhas.length} um="manutenção" varios="manutenções">
        {d.podeMudar && (
          <Button type="button" onClick={aoIncluir}>
            ＋ Nova manutenção
          </Button>
        )}
      </TituloLista>
      {d.servicos.length === 0 ? (
        <Card className={`p-6 text-center text-sm ${texto2}`}>
          <b className="block text-foreground">Nenhuma manutenção na agenda ainda</b>
          {d.podeMudar ? 'Inclua a primeira: a caixa de gordura, a coifa, o filtro do ar-condicionado.' : 'Quem inclui é o gerente da loja ou o presidente.'}
        </Card>
      ) : (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: base.length }}
            opcoes={opcoes.map((f) => ({ rotulo: f.nome, n: quantos(f.id), tom: COR_DO_FILTRO[f.id] }))}
            valor={opcoes.findIndex((f) => f.id === situacao)}
            aoMudar={(i) => setSituacao(i < 0 ? null : opcoes[i].id)}
          />
          <Filtros>
            <FiltroBusca id="agenda-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar aparelho ou serviço" />
            {d.lojas.length > 1 && <FiltroSelect id="agenda-loja" rotulo="Loja" todos="Todas as lojas" opcoes={d.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={daLoja} aoMudar={setLoja} />}
          </Filtros>
          {linhas.length > 0 ? (
            <ListaDados
              legenda="A agenda de manutenção"
              linhas={linhas}
              chave={(s) => s.id}
              nome={(s) => nomeDaLinha(s.nome, s.que, s.loja)}
              colunas={colunas}
              acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (s) => aoAbrir({ que: 'servico', id: s.id, nome: s.nome }) }]}
            />
          ) : (
            <NadaComEsteFiltro titulo="Nada com esse filtro" />
          )}
        </>
      )}
    </section>
  );
}

export function NadaComEsteFiltro({ titulo }: { titulo: string }) {
  return (
    <Card className={`p-6 text-center text-sm ${texto2}`}>
      <b className="block text-foreground">{titulo}</b>
      Mude a busca, a loja ou a situação.
    </Card>
  );
}
