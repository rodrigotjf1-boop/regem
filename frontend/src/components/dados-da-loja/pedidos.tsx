'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados, type FiltroDosPedidos } from '@/lib/api-dados-da-loja';
import { idDoEndereco, situacao, SITUACOES, TOM, type LinhaDaLista, type ListaDoPresidente, type ListaDosPedidos } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { AlguemPediu } from './alguem-pediu';
import { GavetaDoPedido } from './gaveta-do-pedido';
import { ParteDaGerencia } from './parte-da-gerencia';
import { FaixaDe, Linhas, NinguemPediu, Quadrinho } from './pecas';

// PEDIDOS (protótipo `mockups/regem-dados-da-loja.html`, "Pedidos"): o que pede o presidente, os próximos dias e a lista no modelo do Estoque. O servidor
// decide o que cada um vê: a resposta da gerência já vem só com a parte dela, e a tela mostra uma ou outra pelo `papel` que ele devolve.

const TODOS: FiltroDosPedidos = { situacao: 'todos', busca: '', unidadeId: '', pagina: 1 };
const mesmoFiltro = (a: FiltroDosPedidos, b: FiltroDosPedidos) => a.situacao === b.situacao && a.busca === b.busca && a.unidadeId === b.unidadeId && a.pagina === b.pagina;
const NAO_ABRIU = 'Não consegui carregar os pedidos agora. Os prazos seguem contando, e o aviso do dia seguro sai do mesmo jeito.';

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** Quem não pode ver: o servidor disse por quê, e tentar de novo não muda. */
  | { tipo: 'fora'; msg: string }
  | { tipo: 'pronto'; dados: ListaDosPedidos; filtro: FiltroDosPedidos; velha: boolean };

/** O que se resolve em outra parte da tela: as câmeras, e o caso do que vazou. Sem o id, é um caso novo. */
interface OutrasPartes {
  aoIrParaCameras: () => void;
  aoIrParaVazou: (caso: string | null) => void;
}
export function Pedidos({ aoIrParaCameras, aoIrParaVazou }: OutrasPartes) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [f, setF] = useState<FiltroDosPedidos>(TODOS);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [aberto, setAberto] = useState<{ id: string; tipo: LinhaDaLista['tipo'] } | null>(null);
  const [novo, setNovo] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  // Os filtros continuam na tela, com as lojas da última leitura boa, quando uma leitura falha.
  const base = useRef<ListaDoPresidente | null>(null);
  const mudar = (campos: Partial<FiltroDosPedidos>) => setF((a) => ({ ...a, pagina: 1, ...campos }));

  // O caso no Atendimento e o aviso do Mister abrem `/dados-da-loja?pedido=<id>` já na gaveta.
  useEffect(() => {
    const id = idDoEndereco(new URLSearchParams(window.location.search), 'pedido');
    if (id) setAberto({ id, tipo: 'pedido' });
  }, []);
  const fecharPedido = () => {
    setAberto(null);
    if (new URLSearchParams(window.location.search).has('pedido')) window.history.replaceState(null, '', window.location.pathname);
  };

  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, pagina: 1, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiDados.listar(f),
      (dados) => {
        if (dados.papel === 'presidente') base.current = dados;
        setEstado({ tipo: 'pronto', dados, filtro: f, velha: false });
      },
      (e) => {
        if (e instanceof ApiError && e.status === 403) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Seu perfil não vê os pedidos de dados.') });
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) ? { ...antes, velha: true } : { tipo: 'erro', msg: NAO_ABRIU }));
      },
      () => setLendo(false),
    );
  }, [ler, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const recarregar = () => {
    ler.invalidar();
    setVez((n) => n + 1);
  };
  const limpar = () => {
    setTexto('');
    setF(TODOS);
  };

  const dados = estado.tipo === 'pronto' ? estado.dados : null;
  const doPresidente = dados?.papel === 'presidente' ? dados : null;
  const conhecida = doPresidente ?? base.current;

  const filtros = conhecida && (
    <Filtros>
      <FiltroBusca id="dados-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar nome ou pedido" />
      {conhecida.lojas.length > 1 && (
        <FiltroSelect id="dados-filtro-loja" rotulo="Loja" todos="Todas as lojas" opcoes={conhecida.lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={f.unidadeId} aoMudar={(unidadeId) => mudar({ unidadeId })} />
      )}
    </Filtros>
  );
  const botoes = (
    <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={() => setNovo(true)}>
        Alguém pediu
      </Button>
      <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoIrParaVazou(null)}>
        {dados?.papel === 'gerente' ? 'Sumiu ou vazou alguma coisa' : 'Vazou alguma coisa'}
      </Button>
    </div>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os pedidos…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo === 'fora') corpo = <EmptyState icon="🔒" title={estado.msg} />;
  else if (estado.tipo === 'erro')
    corpo = (
      <div className="space-y-3">
        {filtros}
        <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60 break-words">{estado.msg}</span>
          <Button type="button" variant="outline" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        </Card>
      </div>
    );
  else
    corpo = (
      <div className={cn('space-y-4', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">Não consegui ler os pedidos de novo. A lista é a da leitura de antes, e os prazos seguem contando.</span>
            <Button type="button" variant="outline" size="sm" onClick={recarregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {estado.dados.papel === 'gerente' ? (
          <ParteDaGerencia dados={estado.dados} botoes={botoes} aoMudar={recarregar} aoIrParaCameras={aoIrParaCameras} aoIrParaVazou={aoIrParaVazou} />
        ) : nadaAinda(estado.dados, estado.filtro) && !temCaso(estado.dados) ? (
          <NinguemPediu botao={botoes} />
        ) : (
          <ListaDosPedidosDaLoja
            d={estado.dados}
            f={f}
            nenhum={nadaAinda(estado.dados, estado.filtro)}
            filtros={filtros}
            botoes={botoes}
            aoFiltrar={mudar}
            aoLimpar={limpar}
            aoAbrir={(id, tipo) => setAberto({ id, tipo })}
            aoVerOCaso={aoIrParaVazou}
          />
        )}
      </div>
    );

  return (
    <>
      {corpo}
      {aberto && (
        <GavetaDoPedido key={aberto.id} id={aberto.id} tipo={aberto.tipo} aoAbrir={(id) => setAberto({ id, tipo: 'pedido' })} aoFechar={fecharPedido} aoMudar={recarregar} />
      )}
      {novo && dados && (
        <AlguemPediu
          presidente={dados.papel === 'presidente'}
          lojas={dados.papel === 'presidente' ? dados.lojas : dados.loja ? [dados.loja] : []}
          guarda={dados.guarda}
          hoje={dados.hoje}
          oferecerCardapio={dados.oferecerCardapio}
          aoAbrir={(id) => {
            setNovo(false);
            setAberto({ id, tipo: 'pedido' });
          }}
          aoFechar={() => setNovo(false)}
          aoMudar={recarregar}
        />
      )}
    </>
  );
}

/** Ninguém pediu nada, em loja nenhuma. A situação não entra: ela já vem da contagem. */
const nadaAinda = (d: ListaDoPresidente, f: FiltroDosPedidos) => d.contagem.todos === 0 && !f.busca && !f.unidadeId;
/** Um caso de vazamento pede algo, ou tem prazo chegando: a parte de cima aparece mesmo sem nenhum pedido. */
const temCaso = (d: ListaDoPresidente) => !!d.casos.faixa || d.casos.pede.length > 0 || d.dias.length > 0;

function ListaDosPedidosDaLoja({
  d,
  f,
  nenhum,
  filtros,
  botoes,
  aoFiltrar,
  aoLimpar,
  aoAbrir,
  aoVerOCaso,
}: {
  d: ListaDoPresidente;
  f: FiltroDosPedidos;
  nenhum: boolean;
  filtros: React.ReactNode;
  botoes: React.ReactNode;
  aoFiltrar: (campos: Partial<FiltroDosPedidos>) => void;
  aoLimpar: () => void;
  aoAbrir: (id: string, tipo: LinhaDaLista['tipo']) => void;
  aoVerOCaso: (id: string) => void;
}) {
  // O caso vem na frente: o prazo dele se conta em dias úteis, e o do pedido, em semanas.
  const pede = [
    ...d.casos.pede.map((c) => ({ ...c, rotulo: 'Ver o caso', ver: () => aoVerOCaso(c.id) })),
    ...d.pede.map((p) => ({ ...p, rotulo: 'Ver o pedido', ver: () => aoAbrir(p.id, 'pedido') })),
  ];
  // A situação sem nenhum pedido some do filtro, menos a que está escolhida.
  const situacoes = SITUACOES.filter((s) => d.contagem[s.v] > 0 || s.v === f.situacao);
  const paginas = Math.ceil(d.total / d.porPagina);
  return (
    <div className="space-y-5">
      {d.casos.faixa && <FaixaDe faixa={d.casos.faixa} />}
      {d.faixa && <FaixaDe faixa={d.faixa} />}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Quadrinho id="dados-pede" titulo="O que pede você" vazio={pede.length ? null : 'Nada espera você agora.'}>
          <Linhas
            itens={pede.map((p, i) => ({
              chave: p.id,
              titulo: p.nome,
              texto: p.texto,
              lado: (
                <Button type="button" size="sm" variant={i ? 'outline' : 'default'} aria-label={`${p.rotulo}: ${p.nome}`} onClick={p.ver}>
                  Ver
                </Button>
              ),
            }))}
          />
        </Quadrinho>
        <Quadrinho id="dados-dias" titulo="Os próximos dias" vazio={d.dias.length ? null : 'Nenhum prazo nos próximos 14 dias.'}>
          <Linhas itens={d.dias.map((x) => ({ chave: `${x.id}-${x.qual}`, titulo: x.dia, texto: x.texto, lado: <Selo tom={TOM[x.tom]}>{x.qual}</Selo> }))} />
        </Quadrinho>
      </div>

      <section className="space-y-3" aria-labelledby="dados-pedidos">
        <TituloLista id="dados-pedidos" titulo="Pedidos das pessoas" total={d.contagem.todos} mostrando={d.total} um="pedido" varios="pedidos">
          {botoes}
        </TituloLista>
        {!nenhum && (
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: d.contagem.todos }}
            opcoes={situacoes.map((s) => ({ rotulo: s.rotulo, n: d.contagem[s.v], tom: s.tom === 'critico' || s.tom === 'aviso' ? s.tom : undefined }))}
            valor={situacoes.findIndex((s) => s.v === f.situacao)}
            aoMudar={(i) => aoFiltrar({ situacao: i < 0 ? 'todos' : situacoes[i].v })}
          />
        )}
        {!nenhum && filtros}
        {nenhum ? (
          <p className={`rounded-lg border border-border bg-card p-3 text-sm ${texto2}`}>Ninguém pediu nada até agora. Quando alguém pedir os dados, o pedido entra aqui com o prazo contado.</p>
        ) : d.itens.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhum pedido com esse filtro</b>
            Mude a busca, a loja ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<LinhaDaLista>
            legenda="Pedidos das pessoas, com o último dia e o dia seguro"
            linhas={d.itens}
            chave={(l) => l.id}
            nome={(l) => l.nome}
            colunas={[
              {
                titulo: 'Quem pediu',
                celula: (l) => (
                  <NomeComApoio
                    nome={l.nome}
                    apoio={
                      <>
                        <span className="block">{l.quem}</span>
                        <span className="block">{l.quer}</span>
                      </>
                    }
                  />
                ),
              },
              { titulo: 'Chegou em', celula: (l) => <span className="font-mono">{l.chegou}</span> },
              {
                titulo: 'Último dia',
                celula: (l) => (
                  <span className="block">
                    {l.feitoEm ? `Feito em ${l.feitoEm}` : <span className="font-mono">{l.ultimo}</span>}
                    {l.gravador && !l.feitoEm && <span className={`block text-xs ${texto2}`}>O gravador apaga</span>}
                  </span>
                ),
              },
              { titulo: 'Dia seguro', celula: (l) => (l.seguro ? <span className="font-mono">{l.seguro}</span> : <span className={texto2}>Não tem</span>) },
              {
                titulo: 'Situação',
                celula: (l) => (
                  <span className="block min-w-0">
                    <Selo tom={situacao(l.situacao).tom} quebrar>
                      {situacao(l.situacao).rotulo}
                    </Selo>
                    {l.nota && <span className={`mt-1 block break-words text-xs ${texto2}`}>{l.nota}</span>}
                  </span>
                ),
              },
            ]}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (l) => aoAbrir(l.id, l.tipo), tom: 'primaria' }]}
          />
        )}
        {paginas > 1 && (
          <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas dos pedidos">
            <span className={texto2}>
              Página {d.pagina} de {paginas}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={d.pagina <= 1} onClick={() => aoFiltrar({ pagina: d.pagina - 1 })}>
                Anterior
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={d.pagina >= paginas} onClick={() => aoFiltrar({ pagina: d.pagina + 1 })}>
                Próxima
              </Button>
            </span>
          </nav>
        )}
      </section>
    </div>
  );
}
