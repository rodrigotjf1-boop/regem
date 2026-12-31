'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Carregando } from '@/components/manutencao/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { apiTreino } from '@/lib/api-treino-equipe';
import { ajustesNaTela, corpoDosAjustes, type AjustesDoSalao } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { ajustesDoTreinoNaTela, corpoDoTreino, type AjustesDoTreino } from '@/lib/treino-equipe';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// OS AJUSTES DO SALÃO E DOS TREINOS, de cada loja, numa gaveta só, pelo botão "Ajustes" das duas telas: o presidente muda, e o gerente vê. São
// duas portas: cada uma recebe só o que mudou nela (V16), e a que falhar não desfaz a outra. Mexer na conta do cliente, mandar aula fora do turno
// e ver quem errou não são ajustes: não existem.

const ID = 'salao-ajustes';
const NAO_LEU = 'Não consegui ler os ajustes agora.';
/** O que está ligado para a loja: a gaveta só mostra os ajustes do que existe aqui. */
export interface OQueEstaLigado {
  salao: boolean;
  treino: boolean;
}
interface Lidos {
  salao: AjustesDoSalao | null;
  treino: AjustesDoTreino | null;
}
const nunca = (texto: string) => () => <span className="block break-words text-sm font-semibold">🔒 {texto}</span>;

function gruposDoSalao(a: Pick<AjustesDoSalao, 'temVaranda' | 'lojaSemAviso'>, aoContar: (() => void) | null): GrupoDeAjustes[] {
  return [
    {
      titulo: 'As placas',
      itens: [
        {
          id: 'fotoMeses', rotulo: 'Pedir foto nova', ajuda: 'Depois de pintura ou reforma, ele pede antes.', tipo: 'selecao',
          opcoes: [{ v: '3', rotulo: 'A cada 3 meses' }, { v: '6', rotulo: 'A cada 6 meses' }],
        },
        { id: 'avisarPreco', rotulo: 'Avisar quando o preço mudar', ajuda: 'A lista da porta e o cardápio em braile ficam velhos.', tipo: 'chave' },
        ...(aoContar
          ? [{
              id: 'oQueFaz', rotulo: 'O que a loja faz', ajuda: 'É por aqui que eu sei quais placas valem para ela.', tipo: 'livre' as const, palavras: 'bebida música varanda lotação reforma',
              desenhar: () => (
                <Button type="button" size="sm" variant="outline" onClick={aoContar}>
                  Mudar
                </Button>
              ),
            }]
          : []),
      ],
    },
    {
      titulo: 'A conta do cliente',
      nota: a.lojaSemAviso ? `Na loja com servidor, o aviso aparece depois da versão ${a.lojaSemAviso} do Regem nele.` : undefined,
      itens: [
        { id: 'avisarNaComanda', rotulo: 'Avisar na hora, na comanda', ajuda: 'Quem lança vê o aviso. A venda não trava.', tipo: 'chave' },
        {
          id: 'avisarCobrancas', rotulo: 'Mandar o resumo', ajuda: 'O que conferir nas contas, pelo Mister.', tipo: 'selecao',
          opcoes: [{ v: 'dia', rotulo: 'Todo dia' }, { v: 'semana', rotulo: 'Toda segunda' }, { v: 'tela', rotulo: 'Só na tela' }],
        },
        { id: 'mexer', rotulo: 'Mexer na conta do cliente', tipo: 'livre', desenhar: nunca('Nunca') },
      ],
    },
    {
      titulo: 'A noite de show',
      itens: [
        {
          id: 'listaDaNoite', rotulo: 'Mostrar o que falta para o show', ajuda: 'No alto da tela do Salão, e pelo Mister, que avisa de novo 2 horas antes de abrir.', tipo: 'selecao',
          opcoes: [{ v: 'vespera', rotulo: 'Na véspera' }, { v: 'dois_dias', rotulo: '2 dias antes' }],
        },
        {
          id: 'baixarSom', rotulo: 'Baixar o som', ajuda: 'O combinado da loja. A regra do barulho muda de rua para rua.', tipo: 'selecao',
          opcoes: ['21:00', '22:00', '23:00'].map((h) => ({ v: h, rotulo: `Às ${h}` })),
        },
        ...(a.temVaranda
          ? [{
              id: 'recolherVaranda', rotulo: 'Recolher a varanda', ajuda: 'Na capital paulista, até a 1h.', tipo: 'selecao' as const,
              opcoes: ['00:30', '00:45'].map((h) => ({ v: h, rotulo: `Às ${h}` })),
            }]
          : []),
      ],
    },
  ];
}
const GRUPO_DO_CURSO: GrupoDeAjustes = {
  titulo: 'O curso que a lei pede',
  nota: 'Vale na loja da cidade ou do estado que pede o curso.',
  itens: [
    {
      id: 'cursoDias', rotulo: 'Avisar antes de vencer', ajuda: 'O Mister avisa você.', tipo: 'selecao',
      opcoes: [{ v: '60', rotulo: '60 e 30 dias antes' }, { v: '30', rotulo: '30 dias antes' }, { v: '15', rotulo: '15 dias antes' }],
    },
    { id: 'conferirEscala', rotulo: 'Conferir a escala', ajuda: 'Mostrar a hora sem ninguém treinado, e a troca que resolve.', tipo: 'chave' },
  ],
};
const GRUPO_DOS_TREINOS: GrupoDeAjustes = {
  titulo: 'Os treinos',
  itens: [
    { id: 'porSemana', rotulo: 'Aulas por pessoa, na semana', ajuda: 'Mais do que isso, ninguém lê.', tipo: 'selecao', opcoes: ['1', '2', '3'].map((v) => ({ v, rotulo: `Até ${v}` })) },
    { id: 'porErro', rotulo: 'Propor aula por erro repetido', ajuda: 'Quantas vezes, no mês, o mesmo erro.', tipo: 'selecao', opcoes: ['3', '5', '8'].map((v) => ({ v, rotulo: `${v} vezes` })) },
    { id: 'porOnde', rotulo: 'Por onde a aula chega', tipo: 'livre', desenhar: () => <span className="block break-words text-sm font-semibold">No Mural e em Tarefas</span> },
    { id: 'foraDoTurno', rotulo: 'Mandar fora do turno', tipo: 'livre', desenhar: nunca('Nunca') },
    { id: 'quemErrou', rotulo: 'Ver quem errou a pergunta', tipo: 'livre', desenhar: nunca('Só a própria pessoa') },
  ],
};
const naTela = (d: Lidos): Valores => ({ ...(d.salao ? ajustesNaTela(d.salao) : {}), ...(d.treino ? ajustesDoTreinoNaTela(d.treino) : {}) });

/** A parte que não existe nesta loja não é uma falha: os ajustes dela não aparecem. */
const seExiste = <T,>(ligada: boolean, ler: () => Promise<T>, desligada: string): Promise<T | null> =>
  ligada ? ler().catch((e: unknown) => (e instanceof ApiError && e.code === desligada ? null : Promise.reject(e))) : Promise.resolve(null);
async function lerOsDois(lojaId: string, ligado: OQueEstaLigado): Promise<Lidos> {
  const [salao, treino] = await Promise.all([
    seExiste(ligado.salao, () => apiSalao.ajustes(lojaId), 'SALAO_INDISPONIVEL'),
    seExiste(ligado.treino, () => apiTreino.ajustes(lojaId), 'TREINO_INDISPONIVEL'),
  ]);
  return { salao, treino };
}
/** `deAgora`: o que ficou guardado, ou o que outra pessoa salvou antes. */
async function gravar<A>(chamar: () => Promise<A>): Promise<{ deAgora?: A; erro?: string }> {
  try {
    return { deAgora: await chamar() };
  } catch (e) {
    return { deAgora: e instanceof ApiError && e.code === 'MUDOU' ? doErro<{ ajustes: A }>(e).ajustes : undefined, erro: handleApiError(e, 'tente de novo.') };
  }
}

type DaTela = { ligado: OQueEstaLigado; aoSalvo: () => void; aoPender: (quantos: number) => void; aoContar: ((lojaId: string) => void) | null };

function AjustesDaLoja({ lojaId, ligado, ...resto }: DaTela & { lojaId: string; aoEscolher: (id: string) => void }) {
  const { l, carregar, trocar } = useLeitura(() => lerOsDois(lojaId, ligado), 0, NAO_LEU);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo os ajustes" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const cabeca = l.v.salao ?? l.v.treino;
  if (!cabeca) return <Card className="p-4 text-sm">Nada disto está ligado nesta loja.</Card>;
  return <Formulario dados={l.v} cabeca={cabeca} aoTrocar={trocar} ligado={ligado} {...resto} />;
}

function Formulario({
  dados,
  cabeca,
  aoTrocar,
  aoEscolher,
  aoSalvo,
  aoPender,
  aoContar,
}: DaTela & { dados: Lidos; cabeca: Pick<AjustesDoSalao, 'loja' | 'lojas' | 'podeMudar'>; aoTrocar: (d: Lidos) => void; aoEscolher: (id: string) => void }) {
  const loja = cabeca.loja.id;
  const { salao, treino } = dados;
  const temVaranda = !!salao?.temVaranda;
  const lojaSemAviso = salao?.lojaSemAviso ?? null;
  const [temSalao, temTreino] = [!!salao, !!treino];
  const grupos = useMemo(
    () => [...(temSalao ? gruposDoSalao({ temVaranda, lojaSemAviso }, aoContar ? () => aoContar(loja) : null) : []), ...(temTreino ? [GRUPO_DOS_TREINOS] : []), ...(temSalao ? [GRUPO_DO_CURSO] : [])],
    [temSalao, temTreino, temVaranda, lojaSemAviso, aoContar, loja],
  );
  const salvos: Valores = naTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = cabeca.podeMudar ? alterados(grupos, valores, salvos) : [];
  const pender = useRef(aoPender);
  pender.current = aoPender;
  // Antes de a tela ser pintada: quem fecha logo depois de mudar também é perguntado.
  useLayoutEffect(() => pender.current(mudaram.length), [mudaram.length]);
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    const enviados = valores;
    const doSalao = corpoDosAjustes(valores, mudaram);
    const doTreino = corpoDoTreino(valores, mudaram);
    const novos: Lidos = { ...dados };
    /** O que uma das portas recusou continua na tela, por salvar. */
    const porSalvar: string[] = [];
    const erros = new Set<string>();
    const anotar = (corpo: object, r: { erro?: string }) => {
      if (!r.erro) return;
      porSalvar.push(...Object.keys(corpo));
      erros.add(r.erro);
    };
    if (salao && Object.keys(doSalao).length) {
      const r = await gravar(() => apiSalao.mudarAjustes({ lojaId: loja, versao: salao.versao, ...doSalao }));
      novos.salao = r.deAgora ?? salao;
      anotar(doSalao, r);
    }
    if (treino && Object.keys(doTreino).length) {
      const r = await gravar(() => apiTreino.mudarAjustes({ lojaId: loja, versao: treino.versao, ...doTreino }));
      novos.treino = r.deAgora ?? treino;
      anotar(doTreino, r);
    }
    // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
    setValores((agora) => ({ ...valoresDepoisDeSalvar(enviados, agora, naTela(novos)), ...Object.fromEntries(porSalvar.map((chave) => [chave, agora[chave]])) }));
    aoTrocar(novos);
    setSalvando(false);
    if (porSalvar.length < mudaram.length) aoSalvo();
    if (erros.size) return setErro([...erros].join(' '));
    toast.success('Ajustes salvos.');
    irParaOTitulo();
  };

  return (
    <div className="space-y-4">
      {cabeca.lojas.length > 1 && <FiltroSelect id="salao-ajustes-loja" rotulo="Loja" opcoes={cabeca.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={loja} aoMudar={aoEscolher} />}
      {!cabeca.podeMudar && <p className={`break-words text-sm ${texto2}`}>Estes ajustes são do presidente. Você cuida das placas, das cobranças e das aulas da sua loja.</p>}
      <Ajustes
        id={ID}
        titulo={cabeca.lojas.length > 1 ? cabeca.loja.nome : temTreino ? 'Salão e treinos' : 'Salão'}
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
          irParaOTitulo();
        }}
        salvando={salvando}
        erro={erro}
        somenteLer={!cabeca.podeMudar}
      />
    </div>
  );
}

/** Fechar, trocar de loja ou abrir "O que a loja faz" com algo por salvar pergunta antes. */
export function GavetaDosAjustes({
  lojaInicial,
  ligado,
  aoSalvo,
  aoContar,
  aoFechar,
  voltarPara,
}: {
  /** A loja em que a gaveta abre: uma das que a pessoa vê. */
  lojaInicial: string;
  ligado: OQueEstaLigado;
  aoSalvo: () => void;
  /** Nulo para quem só vê, e na tela dos treinos. */
  aoContar: ((lojaId: string) => void) | null;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const [loja, setLoja] = useState(lojaInicial);
  const [pendentes, setPendentes] = useState(0);
  const [depois, setDepois] = useState<(() => void) | null>(null);
  const sair = (fazer: () => void) => (pendentes ? setDepois(() => fazer) : fazer());
  return (
    <>
      <Gaveta titulo="Ajustes" aoFechar={() => sair(aoFechar)} voltarPara={voltarPara} media>
        <AjustesDaLoja
          key={loja}
          lojaId={loja}
          ligado={ligado}
          aoSalvo={aoSalvo}
          aoPender={setPendentes}
          aoEscolher={(id) => sair(() => setLoja(id))}
          aoContar={aoContar && ((id) => sair(() => aoContar(id)))}
        />
      </Gaveta>
      {depois && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setDepois(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setDepois(null)}>
                Continuar editando
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setDepois(null);
                  setPendentes(0);
                  depois();
                }}
              >
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </>
  );
}
