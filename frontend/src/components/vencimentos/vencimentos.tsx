'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2 } from '@/components/ui/lista';
import { Card } from '@/components/ui/card';
import { apiVencimentos, type ListaDePapeis, type OpcoesDeVencimentos, type PapelDaLista, type PapelDetalhe } from '@/lib/api-vencimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SELO_DA_SITUACAO, SITUACOES_DA_LISTA, dataCheia, quantoFalta } from './partes';
import { GavetaDoPapel } from './gaveta-do-papel';
import { GavetaGuardar, type Preenchido } from './gaveta-guardar';
import { GavetaPrecisa } from './gaveta-precisa';

// VENCIMENTOS — a lista "Papéis e prazos" (fase V1; protótipo `mockups/regem-vencimentos.html`, aba "Vencimentos"; VD-1 a
// VD-9; mig 602). O modelo do Estoque: as situações com a quantidade (contadas no SERVIDOR, com a busca e os filtros)
// filtram, a busca, o tipo e a loja, e "Abrir" mostra o papel numa gaveta. A ordem é a do último dia seguro (o servidor).
// O que o gerente não pode ver (contrato, seguro, auto de infração, papel de sócio) nem chega aqui: a API não devolve (VD-2).

type Estado = { tipo: 'carregando' } | { tipo: 'erro' } | { tipo: 'pronto'; dados: ListaDePapeis };

const LIMITE = 200;

export function Vencimentos() {
  const [opcoes, setOpcoes] = useState<OpcoesDeVencimentos | null>(null);
  const [erroOpcoes, setErroOpcoes] = useState(false);
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [situacao, setSituacao] = useState(-1);
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [categoria, setCategoria] = useState('');
  const [loja, setLoja] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [aberto, setAberto] = useState<string | null>(null);
  const [guardar, setGuardar] = useState<{ editar?: PapelDetalhe; preenchido?: Preenchido } | null>(null);
  const [precisa, setPrecisa] = useState(false);
  const lerLista = useRef(soAMaisNova()).current;
  const lerOpcoes = useRef(soAMaisNova()).current;

  const carregarOpcoes = useCallback(() => {
    setErroOpcoes(false);
    lerOpcoes(
      () => apiVencimentos.opcoes(),
      (o) => setOpcoes(o),
      () => setErroOpcoes(true),
    );
  }, [lerOpcoes]);
  useEffect(() => carregarOpcoes(), [carregarOpcoes]);

  // V2: o "Ver o papel" do Mister abre `/vencimentos?papel=<id>` com a gaveta do papel. Quem pode ver é a régua do servidor
  // (VD-2): o papel que a pessoa não vê volta 404 e a gaveta mostra a mensagem dele.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('papel');
    if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) setAberto(id);
  }, []);

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const filtroSituacao = situacao >= 0 ? SITUACOES_DA_LISTA[situacao].id : undefined;
  useEffect(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    lerLista(
      () => apiVencimentos.listar({ situacao: filtroSituacao, categoria: categoria || undefined, unidadeId: loja || undefined, busca: buscaAplicada || undefined, limite: LIMITE }),
      (dados) => setEstado({ tipo: 'pronto', dados }),
      () => setEstado({ tipo: 'erro' }),
    );
  }, [lerLista, filtroSituacao, categoria, loja, buscaAplicada, recarga]);

  const recarregar = () => {
    lerLista.invalidar();
    setRecarga((n) => n + 1);
  };
  const limpar = () => {
    setSituacao(-1);
    setBusca('');
    setBuscaAplicada('');
    setCategoria('');
    setLoja('');
  };

  const variasLojas = (opcoes?.lojas.length ?? 0) > 1;
  const gerente = opcoes?.nivel === 'gerente';
  const comFiltro = !!(buscaAplicada || categoria || loja);

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando') {
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">Carregando os papéis…</p>
        <SkeletonList rows={4} />
      </div>
    );
  } else if (estado.tipo === 'erro') {
    corpo = (
      <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-60">Não consegui abrir os vencimentos agora. Os avisos do último dia seguro continuam saindo.</span>
        <Button type="button" variant="outline" size="sm" onClick={recarregar}>
          Tentar de novo
        </Button>
      </Card>
    );
  } else {
    const { dados } = estado;
    const nada = dados.contagens.todos === 0 && !comFiltro;
    corpo = nada ? (
      <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
        <p className="font-display text-base font-bold">Nenhum papel guardado ainda</p>
        <p className={texto2}>Comece pela lista do que uma loja precisa ter, ou guarde a foto de um papel.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={() => setPrecisa(true)} disabled={!opcoes}>
            Ver o que esta loja precisa ter
          </Button>
          <Button type="button" variant="outline" onClick={() => setGuardar({})} disabled={!opcoes}>
            Guardar um papel
          </Button>
        </div>
      </Card>
    ) : (
      <div className="space-y-3">
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: dados.contagens.todos }}
          opcoes={SITUACOES_DA_LISTA.map((s) => ({ rotulo: s.rotulo, n: dados.contagens[s.id] ?? 0, tom: s.tom }))}
          valor={situacao}
          aoMudar={setSituacao}
        />
        <Filtros>
          <FiltroBusca id="venc-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar papel, número ou órgão" />
          <FiltroSelect
            id="venc-tipo"
            rotulo="Tipo"
            todos="Todos os tipos"
            opcoes={(opcoes?.categorias ?? []).map((c) => ({ v: c.id, rotulo: c.nome }))}
            valor={categoria}
            aoMudar={setCategoria}
          />
          {variasLojas && (
            <FiltroSelect
              id="venc-loja"
              rotulo="Loja"
              todos="Todas as lojas"
              opcoes={(opcoes?.lojas ?? []).map((l) => ({ v: l.id, rotulo: l.nome }))}
              valor={loja}
              aoMudar={setLoja}
            />
          )}
        </Filtros>
        {dados.itens.length === 0 ? (
          <Vazio>
            <span className="flex flex-col items-center gap-2">
              <b className="text-foreground">Nenhum papel nesta situação</b>
              Mude a situação, a busca ou o tipo.
              <Button type="button" variant="outline" size="sm" onClick={limpar}>
                Limpar os filtros
              </Button>
            </span>
          </Vazio>
        ) : (
          <ListaDados<PapelDaLista>
            legenda="Papéis e prazos"
            linhas={dados.itens}
            chave={(r) => r.id}
            nome={(r) => `${r.nome} · ${r.loja}`}
            colunas={[
              {
                titulo: 'Papel',
                celula: (r) => <NomeComApoio nome={r.nome} apoio={[r.categoria === 'saude' ? r.pessoa : null, variasLojas ? r.loja : null, r.orgao].filter(Boolean).join(' · ') || undefined} />,
              },
              { titulo: 'Situação', celula: (r) => <Selo tom={SELO_DA_SITUACAO[r.situacao].tom}>{SELO_DA_SITUACAO[r.situacao].rotulo}</Selo> },
              {
                titulo: 'Último dia seguro',
                celula: (r) =>
                  r.diaSeguro ? (
                    <span className="block">
                      <span className="font-mono">{dataCheia(r.diaSeguro)}</span>
                      <span className={`block text-xs ${texto2}`}>{quantoFalta(r.diaSeguro, r.hoje)}</span>
                    </span>
                  ) : (
                    <span className={`text-xs ${texto2}`}>Sem data</span>
                  ),
              },
              {
                titulo: 'Vence',
                celula: (r) =>
                  r.venceEm ? <span className="font-mono">{dataCheia(r.venceEm)}</span> : <span className={`text-xs ${texto2}`}>{r.situacao === 'faltando' ? '—' : 'Sem validade'}</span>,
              },
              { titulo: 'Quem cuida', celula: (r) => r.quemCuida ?? <span className={texto2}>—</span> },
            ]}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (r) => setAberto(r.id), tom: 'primaria' }]}
          />
        )}
        {dados.total > dados.itens.length && (
          <p className={`text-sm ${texto2}`}>
            Mostrando os {dados.itens.length} primeiros de {dados.total}, pelo último dia seguro. Use a busca ou os filtros para achar os outros.
          </p>
        )}
      </div>
    );
  }

  const mostrando = estado.tipo === 'pronto' ? estado.dados.itens.length : 0;
  const total = estado.tipo === 'pronto' ? estado.dados.total : 0;

  return (
    <div className="space-y-4">
      <TituloLista id="venc-titulo" titulo="Papéis e prazos" total={total} mostrando={mostrando} um="papel" varios="papéis" semLeitura={estado.tipo !== 'pronto'}>
        <Button type="button" onClick={() => setGuardar({})} disabled={!opcoes}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          Guardar um papel
        </Button>
        <Button type="button" variant="outline" onClick={() => setPrecisa(true)} disabled={!opcoes}>
          O que esta loja precisa ter
        </Button>
      </TituloLista>
      {erroOpcoes && (
        <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não consegui ler as lojas e os tipos de papel. Sem eles, não dá para guardar um papel agora.</span>
          <Button type="button" variant="outline" size="sm" onClick={carregarOpcoes}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {corpo}
      {gerente && <p className={`text-sm ${texto2}`}>Contratos, seguros e papéis de sócio não aparecem para o gerente.</p>}

      {/* Abrir um papel não depende das opções: sem elas, a gaveta mostra tudo e só "Editar" e "Guardar" esperam. */}
      {aberto && (
        <GavetaDoPapel
          id={aberto}
          opcoes={opcoes}
          aoFechar={() => setAberto(null)}
          aoMudar={recarregar}
          aoAbrirOutro={(id) => setAberto(id)}
          aoEditar={(d) => {
            setAberto(null);
            setGuardar({ editar: d });
          }}
          aoGuardarAMarca={(p) => {
            setAberto(null);
            setGuardar({ preenchido: p });
          }}
        />
      )}
      {guardar && opcoes && (
        <GavetaGuardar
          opcoes={opcoes}
          editar={guardar.editar}
          preenchido={guardar.preenchido ?? (loja ? { unidadeId: loja } : undefined)}
          aoFechar={() => setGuardar(null)}
          aoGuardar={recarregar}
          aoVerNaLista={(id) => {
            setGuardar(null);
            setAberto(id);
          }}
        />
      )}
      {precisa && opcoes && (
        <GavetaPrecisa
          opcoes={opcoes}
          lojaInicial={loja || undefined}
          aoFechar={() => setPrecisa(false)}
          aoMudar={recarregar}
          aoGuardar={(p) => {
            setPrecisa(false);
            setGuardar({ preenchido: p });
          }}
        />
      )}
    </div>
  );
}
