'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { Card } from '@/components/ui/card';
import { apiVencimentos, type ListaDePapeis, type OpcoesDeVencimentos, type PapelDaLista, type PapelDetalhe, type SituacaoDoPapel } from '@/lib/api-vencimentos';
import { emQuanto } from '@/lib/ficha-do-papel';
import type { OrigemDaLeitura } from '@/lib/guardar-papel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SELO_DA_SITUACAO, SITUACOES_COM_O_LEITOR, SITUACOES_DA_LISTA, dataCheia, diasEntre, quantoFalta } from './partes';
import { Faixa } from './pecas';
import { GavetaDoPapel } from './gaveta-do-papel';
import { GavetaGuardar, type Preenchido } from './gaveta-guardar';
import { GavetaPrecisa } from './gaveta-precisa';
import { AjustesDoLeitor } from './leitor/ajustes-do-leitor';
import { CaixaDoPresidente } from './leitor/caixa-do-presidente';
import { ConsumoDaLoja } from './leitor/consumo-da-loja';
import { GavetaDoLeitor } from './leitor/gaveta-do-leitor';

// VENCIMENTOS — a lista "Papéis e prazos" (fase V1; protótipo `mockups/regem-vencimentos.html`, aba "Vencimentos"; VD-1 a
// VD-9; mig 602). O modelo do Estoque: as situações com a quantidade (contadas no SERVIDOR, com a busca e os filtros)
// filtram, a busca, o tipo e a loja, e "Abrir" mostra o papel numa gaveta. A ordem é a do último dia seguro (o servidor).
// O que o gerente não pode ver (contrato, seguro, auto de infração, papel de sócio) nem chega aqui: a API não devolve (VD-2).
//
// Com o leitor de documentos ligado (LD2; protótipo `mockups/regem-leitor-de-documentos.html`, "Depois de guardado"; mig 617), a
// lista mostra a PRÓXIMA data de cada papel no lugar do vencimento e ganha duas situações, "Guardar um papel" começa pela foto, e
// entram a caixa do que a gerência mandou, o consumo da loja e os ajustes da leitura. Desligado, a tela é a de antes.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' } | { tipo: 'pronto'; dados: ListaDePapeis };

const LIMITE = 200;

const COLUNA_QUEM_CUIDA: Coluna<PapelDaLista> = { titulo: 'Quem cuida', celula: (r) => r.quemCuida ?? <span className={texto2}>—</span> };

const COLUNAS_DE_SEMPRE: Coluna<PapelDaLista>[] = [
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
  COLUNA_QUEM_CUIDA,
];

/** O que dizer no lugar da próxima data: o auto resolvido, o papel que falta, a data que passou ou o papel sem data. */
function semProximaData(r: PapelDaLista): string {
  if (r.encerrado) return r.encerrado.frase;
  if (r.situacao === 'faltando') return '—';
  return r.venceEm ? `Venceu em ${dataCheia(r.venceEm)}` : 'Sem data';
}

const COLUNAS_COM_O_LEITOR: Coluna<PapelDaLista>[] = [
  {
    titulo: 'Situação',
    celula: (r) => (
      <span className="block">
        <Selo tom={SELO_DA_SITUACAO[r.situacao].tom}>{SELO_DA_SITUACAO[r.situacao].rotulo}</Selo>
        {r.suspeito && (
          <span className="mt-1 block">
            <Selo tom="critico">Suspeito</Selo>
          </span>
        )}
        {!!r.paraOAdvogado && (
          <span className="mt-1 block">
            <Selo tom="aviso" quebrar>
              {r.paraOAdvogado === 1 ? 'Uma cláusula para o advogado' : `${r.paraOAdvogado} cláusulas para o advogado`}
            </Selo>
          </span>
        )}
      </span>
    ),
  },
  {
    titulo: 'Próxima data',
    celula: (r) =>
      r.proximaData ? (
        <span className="block break-words">
          {r.proximaData.nome}
          <span className="block font-mono">{dataCheia(r.proximaData.dia)}</span>
        </span>
      ) : (
        <span className={`block break-words text-xs ${texto2}`}>{semProximaData(r)}</span>
      ),
  },
  {
    titulo: 'Último dia seguro',
    celula: (r) =>
      // A conta do mês que já passou não tem mais dia seguro: ela fica aqui pelo consumo.
      r.diaSeguro && !(r.situacao === 'em_dia' && r.diaSeguro < r.hoje) ? (
        <span className="block">
          <span className="font-mono">{dataCheia(r.diaSeguro)}</span>
          <span className={`block text-xs ${texto2}`}>{emQuanto(diasEntre(r.hoje, r.diaSeguro))}</span>
        </span>
      ) : (
        <span className={texto2}>—</span>
      ),
  },
  COLUNA_QUEM_CUIDA,
];

export function Vencimentos() {
  const [opcoes, setOpcoes] = useState<OpcoesDeVencimentos | null>(null);
  const [erroOpcoes, setErroOpcoes] = useState(false);
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [situacao, setSituacao] = useState<SituacaoDoPapel | null>(null);
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [categoria, setCategoria] = useState('');
  const [loja, setLoja] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [aberto, setAberto] = useState<string | null>(null);
  const [guardar, setGuardar] = useState<{ editar?: PapelDetalhe; preenchido?: Preenchido } | null>(null);
  const [precisa, setPrecisa] = useState(false);
  // Só com o leitor de documentos ligado:
  const [lendo, setLendo] = useState<OrigemDaLeitura | null>(null);
  const [caixa, setCaixa] = useState(false);
  const [ajustando, setAjustando] = useState(false);
  const lerLista = useRef(soAMaisNova()).current;
  const lerOpcoes = useRef(soAMaisNova()).current;

  /** `calada`: a releitura depois de gravar. Se ela falhar, valem as opções que já estão na tela. */
  const carregarOpcoes = useCallback(
    (calada = false) => {
      if (!calada) setErroOpcoes(false);
      lerOpcoes(
        () => apiVencimentos.opcoes(),
        (o) => setOpcoes(o),
        () => {
          if (!calada) setErroOpcoes(true);
        },
      );
    },
    [lerOpcoes],
  );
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

  useEffect(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    lerLista(
      () => apiVencimentos.listar({ situacao: situacao ?? undefined, categoria: categoria || undefined, unidadeId: loja || undefined, busca: buscaAplicada || undefined, limite: LIMITE }),
      (dados) => setEstado({ tipo: 'pronto', dados }),
      () => setEstado({ tipo: 'erro' }),
    );
  }, [lerLista, situacao, categoria, loja, buscaAplicada, recarga]);

  const leitor = opcoes?.leitor;
  // O aviso do papel que a gerência mandou traz o presidente direto à caixa dele: `/vencimentos?caixa=1`. Para o gerente, e com o leitor
  // desligado, a caixa não existe.
  const temCaixa = typeof leitor?.mandados === 'number';
  useEffect(() => {
    if (temCaixa && new URLSearchParams(window.location.search).get('caixa') === '1') setCaixa(true);
  }, [temCaixa]);

  const recarregar = () => {
    lerLista.invalidar();
    setRecarga((n) => n + 1);
    // Quantos papéis esperam na caixa vem nas opções.
    if (leitor) carregarOpcoes(true);
  };
  const limpar = () => {
    setSituacao(null);
    setBusca('');
    setBuscaAplicada('');
    setCategoria('');
    setLoja('');
  };

  /** Com o leitor, o papel começa pela foto. O de saúde nunca passa por ela: só a data. */
  const guardarUm = (p?: Preenchido) => {
    const preenchido = p ?? (loja ? { unidadeId: loja } : undefined);
    const saude = opcoes?.tipos.find((t) => t.tipo === preenchido?.tipo)?.categoria === 'saude';
    if (leitor && !saude) setLendo({ de: 'novo', ...preenchido });
    else setGuardar({ preenchido });
  };
  const verNaLista = (id: string) => {
    setGuardar(null);
    setLendo(null);
    setAberto(id);
  };
  const sairDosAjustes = () => {
    setAjustando(false);
    setTimeout(() => document.getElementById('venc-titulo')?.focus(), 0);
  };

  if (ajustando) return <AjustesDoLeitor aoVoltar={sairDosAjustes} aoSalvar={() => carregarOpcoes(true)} />;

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
    // Quem diz se a lista veio com o que foi lido é ela mesma: as duas situações a mais vêm na contagem.
    const comOLeitor = dados.contagens.para_conferir !== undefined;
    const situacoes = comOLeitor ? SITUACOES_COM_O_LEITOR : SITUACOES_DA_LISTA;
    const nada = dados.contagens.todos === 0 && !comFiltro;
    corpo = nada ? (
      <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
        <p className="font-display text-base font-bold">Nenhum papel guardado ainda</p>
        <p className={texto2}>
          {comOLeitor && opcoes?.nivel === 'presidente'
            ? 'Comece pelo contrato do aluguel e pelo seguro: são os que mais custam quando a data passa.'
            : 'Comece pela lista do que uma loja precisa ter, ou guarde a foto de um papel.'}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={() => setPrecisa(true)} disabled={!opcoes}>
            Ver o que esta loja precisa ter
          </Button>
          <Button type="button" variant="outline" onClick={() => guardarUm()} disabled={!opcoes}>
            Guardar um papel
          </Button>
        </div>
      </Card>
    ) : (
      <div className="space-y-3">
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: dados.contagens.todos }}
          opcoes={situacoes.map((s) => ({ rotulo: s.rotulo, n: dados.contagens[s.id] ?? 0, tom: s.tom }))}
          valor={situacoes.findIndex((s) => s.id === situacao)}
          aoMudar={(i) => setSituacao(i < 0 ? null : situacoes[i].id)}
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
                celula: (r) => (
                  <NomeComApoio
                    nome={r.nome}
                    apoio={
                      [
                        r.categoria === 'saude' ? r.pessoa : null,
                        variasLojas ? r.loja : null,
                        r.orgao,
                        r.aditivos ? (r.aditivos === 1 ? '1 aditivo' : `${r.aditivos} aditivos`) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || undefined
                    }
                  />
                ),
              },
              ...(comOLeitor ? COLUNAS_COM_O_LEITOR : COLUNAS_DE_SEMPRE),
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
        <Button type="button" onClick={() => guardarUm()} disabled={!opcoes}>
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          Guardar um papel
        </Button>
        <Button type="button" variant="outline" onClick={() => setPrecisa(true)} disabled={!opcoes}>
          O que esta loja precisa ter
        </Button>
        {leitor && !gerente && (
          <Button type="button" variant="outline" onClick={() => setAjustando(true)}>
            Ajustes
          </Button>
        )}
      </TituloLista>
      {erroOpcoes && (
        <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não consegui ler as lojas e os tipos de papel. Sem eles, não dá para guardar um papel agora.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => carregarOpcoes()}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {!!leitor?.mandados && (
        <Faixa tom="info" titulo={leitor.mandados === 1 ? 'A gerência mandou um papel para você' : `A gerência mandou ${leitor.mandados} papéis para você`}>
          <span className="block">Enquanto não estiver guardado, o Regem não conta o prazo.</span>
          <Button type="button" size="sm" className="mt-2" onClick={() => setCaixa(true)}>
            {leitor.mandados === 1 ? 'Ver o papel' : 'Ver os papéis'}
          </Button>
        </Faixa>
      )}
      {corpo}
      {gerente && (
        <p className={`text-sm ${texto2}`}>
          {leitor ? 'Contrato, seguro, auto de infração e convenção ficam com o presidente e o C&O.' : 'Contratos, seguros e papéis de sócio não aparecem para o gerente.'}
        </p>
      )}
      {leitor && <ConsumoDaLoja unidadeId={loja || null} variasLojas={variasLojas} recarga={recarga} aoVer={setAberto} />}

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
            guardarUm(p);
          }}
          aoLer={(o) => {
            setAberto(null);
            setLendo(o);
          }}
        />
      )}
      {guardar && opcoes && (
        <GavetaGuardar
          opcoes={opcoes}
          editar={guardar.editar}
          preenchido={guardar.preenchido}
          aoFechar={() => setGuardar(null)}
          aoGuardar={recarregar}
          aoVerNaLista={verNaLista}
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
            guardarUm(p);
          }}
        />
      )}
      {lendo && opcoes && leitor && (
        <GavetaDoLeitor opcoes={opcoes} leitor={leitor} origem={lendo} aoFechar={() => setLendo(null)} aoMudar={recarregar} aoVer={verNaLista} />
      )}
      {caixa && (
        <CaixaDoPresidente
          variasLojas={variasLojas}
          aoFechar={() => setCaixa(false)}
          aoMudar={recarregar}
          aoLer={(mandado) => {
            setCaixa(false);
            setLendo({ de: 'mandado', mandado });
          }}
        />
      )}
    </div>
  );
}
