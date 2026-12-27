'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen, Pencil } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiPrazos, type FiltroDosPrazos } from '@/lib/api-prazos-pessoas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diaBr, diaCurto, NA_SITUACAO, plural, SITUACOES, TIPOS, type DiaNaTela, type GavetaDoPrazo as Prazo, type ListaDosPrazos, type PrazoNaTela } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, SituacoesContadas, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { AntesDeDesligar } from './antes-de-desligar';
import { DadosQueFaltam } from './dados-que-faltam';
import { Ferias } from './ferias';
import { ForaDaListaDosPrazos } from './fora-da-lista';
import { GavetaDoPrazo } from './gaveta-do-prazo';
import { LicencaDoPai } from './licenca-do-pai';
import { Faixa, SeloDoPrazo } from './pecas';

// PESSOAS › PRAZOS E SINDICATO, parte "Prazos" (protótipo `mockups/regem-prazos-das-pessoas.html`; DP-1, DP-2 e DP-4), no modelo do Estoque:
// o que pede você no alto, as situações contadas no SERVIDOR (que filtram), a busca, o tipo e a loja, e cada prazo numa gaveta. A situação,
// as datas e as frases vêm prontas. O gerente recebe só as datas da loja dele, sem salário, piso nem custo: eles nem vêm na resposta.

const TITULO = 'prazos-titulo';
/** O endereço de um aviso: "exper_<id>". Só o que tem a forma de um prazo abre a gaveta. */
const PRAZO = /^[a-z]+_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Filtro = Required<FiltroDosPrazos>;
const SEM_FILTRO: Filtro = { situacao: '', tipo: '', loja: '', busca: '' };
const CAMPOS = Object.keys(SEM_FILTRO) as (keyof Filtro)[];
const comFiltro = (f: Filtro) => CAMPOS.some((k) => !!f[k]);
const mesmoFiltro = (a: Filtro, b: Filtro) => CAMPOS.every((k) => a[k] === b[k]);

type Estado =
  | { tipo: 'lendo' }
  | { tipo: 'erro'; msg: string }
  /** `filtro`: aquele com que a lista foi LIDA (V64). `velha`: a releitura falhou de passagem, e a lista é a de antes. */
  | { tipo: 'pronto'; d: ListaDosPrazos; filtro: Filtro; velha?: string };
type Vista = { v: 'lista' } | { v: 'dados' } | { v: 'ferias'; pessoa: string } | { v: 'desligar' };

/** Ninguém tem os dados ainda: a tela de Prazos É o formulário deles. Só se decide sem filtro. */
const ehPrimeiraVez = (e: Estado): boolean =>
  e.tipo === 'pronto' && e.d.podeGravar && !comFiltro(e.filtro) && e.d.dados.todos > 0 && e.d.dados.faltam === e.d.dados.todos && e.d.contagem.todos === e.d.contagem.falta;

function Dia({ d, falta }: { d: DiaNaTela | null; falta: boolean }) {
  if (!d) return <span className={texto2}>{falta ? 'Falta o dado' : 'Não tem'}</span>;
  return (
    <span className="block">
      <span className="font-mono">{diaBr(d.dia)}</span>
      <span className={`block text-xs ${texto2}`}>{d.quando}</span>
    </span>
  );
}

function OQuePede({ d, aoAbrir }: { d: ListaDosPrazos; aoAbrir: (id: string) => void }) {
  const { quantos, ate, itens } = d.pedem;
  if (!quantos)
    return d.contagem.todos || d.proximo ? (
      <Faixa tom="ok" titulo="Nenhum prazo pede você agora">
        {d.proximo}
      </Faixa>
    ) : null;
  return (
    <Faixa tom="warn" titulo={`${plural(quantos, 'prazo pede', 'prazos pedem')} você até ${diaCurto(ate)}`}>
      <ul className="mt-1 space-y-1">
        {itens.map((i) => (
          <li key={i.id}>
            <button type="button" className="min-h-6 max-w-full break-words text-left underline underline-offset-2" onClick={() => aoAbrir(i.id)}>
              <b>{i.quem}</b>: {i.frase}
            </button>
          </li>
        ))}
      </ul>
    </Faixa>
  );
}

/** `visivel`: a página guarda esta parte montada enquanto a pessoa olha o sindicato. */
export function PartePrazos({ visivel, aoVerSindicato }: { visivel: boolean; aoVerSindicato: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [f, setF] = useState<Filtro>(SEM_FILTRO);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [vista, setVista] = useState<Vista>({ v: 'lista' });
  const [aberta, setAberta] = useState<{ id: string; inicial?: Prazo | null } | null>(null);
  const [pai, setPai] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  // As lojas da última leitura boa: os filtros continuam na tela quando uma leitura falha.
  const base = useRef<ListaDosPrazos | null>(null);
  const eraPrimeira = useRef(false);
  const eraVisivel = useRef(visivel);
  const mudar = (campos: Partial<Filtro>) => setF((a) => ({ ...a, ...campos }));

  // O link de um prazo abre `/prazos-pessoas?prazo=<id>` com a gaveta; o que a pessoa não vê volta como "não está mais na lista".
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('prazo');
    if (id && PRAZO.test(id)) setAberta({ id: id.toLowerCase() });
  }, []);
  const fechar = () => {
    setAberta(null);
    if (new URLSearchParams(window.location.search).has('prazo')) window.history.replaceState(null, '', window.location.pathname);
  };

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiPrazos.listar(f),
      (d) => {
        base.current = d;
        setEstado({ tipo: 'pronto', d, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, 'Não consegui ler os prazos. Nada mudou.');
        setEstado((antes) =>
          antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg },
        );
      },
      () => setLendo(false),
    );
  }, [ler, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const recarregar = useCallback(() => {
    ler.invalidar();
    setVez((n) => n + 1);
  }, [ler]);
  // De volta do sindicato ou dos ajustes: o que mudou lá muda os prazos daqui.
  useEffect(() => {
    if (visivel && !eraVisivel.current) recarregar();
    eraVisivel.current = visivel;
  }, [visivel, recarregar]);
  const limpar = () => {
    setTexto('');
    setF(SEM_FILTRO);
  };
  /** De volta à lista, com o cursor no título dela; a gaveta do que acabou de ser gravado abre junto. */
  const voltar = useCallback((abrir?: { id: string; inicial?: Prazo | null }) => {
    setVista({ v: 'lista' });
    if (abrir) setAberta(abrir);
    else setTimeout(() => document.getElementById(TITULO)?.focus(), 0);
  }, []);

  // A primeira vez acabou: o formulário deu lugar à lista, e o cursor vai para o título dela.
  const primeira = ehPrimeiraVez(estado);
  useEffect(() => {
    if (eraPrimeira.current && !primeira) document.getElementById(TITULO)?.focus();
    eraPrimeira.current = primeira;
  }, [primeira]);

  const gaveta = aberta && (
    <GavetaDoPrazo
      key={aberta.id}
      id={aberta.id}
      inicial={aberta.inicial}
      voltarPara={TITULO}
      aoFechar={fechar}
      aoMudar={recarregar}
      aoIr={(para) => {
        fechar();
        if (para.para === 'sindicato') aoVerSindicato();
        else setVista({ v: 'ferias', pessoa: para.pessoa });
      }}
    />
  );

  if (vista.v === 'dados') return <DadosQueFaltam primeiraVez={false} aoVoltar={() => voltar()} aoMudou={recarregar} />;
  if (vista.v === 'ferias')
    return (
      <Ferias
        pessoa={vista.pessoa}
        aoVoltar={() => voltar()}
        aoCombinar={(linha, inicial) => {
          recarregar();
          voltar(inicial ? { id: linha, inicial } : undefined);
        }}
      />
    );
  if (vista.v === 'desligar')
    return (
      <>
        <AntesDeDesligar aoVoltar={() => voltar()} aoCompletar={(id) => setAberta({ id })} />
        {gaveta}
      </>
    );
  if (primeira)
    return (
      <>
        <DadosQueFaltam primeiraVez aoVoltar={() => undefined} aoMudou={recarregar} />
        {gaveta}
      </>
    );

  const d = estado.tipo === 'pronto' ? estado.d : null;
  const conhecida = d ?? base.current;
  const lojas = conhecida?.lojas ?? [];
  const filtros = conhecida && (
    <Filtros>
      <FiltroBusca id="prazos-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar pessoa ou prazo" />
      <FiltroSelect id="prazos-tipo" rotulo="Tipo de prazo" todos="Todos os tipos" opcoes={TIPOS} valor={f.tipo} aoMudar={(tipo) => mudar({ tipo })} />
      {lojas.length > 1 && <FiltroSelect id="prazos-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={f.loja} aoMudar={(loja) => mudar({ loja })} />}
    </Filtros>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os prazos…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <div className="space-y-3">
        {filtros}
        <Card className="p-4">
          <Falhou msg={estado.msg} tentar={recarregar} />
        </Card>
      </div>
    );
  else if (estado.d.contagem.todos === 0 && !comFiltro(estado.filtro))
    corpo = (
      <EmptyState
        title={estado.d.dados.todos ? 'Nenhum prazo para contar agora' : 'Ninguém da equipe por aqui'}
        description={estado.d.dados.todos ? 'Quando uma data entrar na conta, ela aparece aqui.' : 'Os prazos aparecem quando as pessoas estão em Cadastros › Colaboradores, com a função e a loja.'}
      />
    );
  else {
    const { contagem, linhas } = estado.d;
    // Uma situação sem nenhum prazo some do filtro, menos a que está escolhida.
    const opcoes = SITUACOES.filter((s) => contagem[s.situacao] > 0 || f.situacao === s.situacao);
    corpo = (
      <div className={cn('space-y-3', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="p-3">
            <Falhou msg={`${estado.velha} A lista é a da leitura de antes.`} tentar={recarregar} />
          </Card>
        )}
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: contagem.todos }}
          opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: contagem[s.situacao], tom: s.tom === 'crit' ? 'critico' : s.tom === 'warn' ? 'aviso' : undefined }))}
          valor={opcoes.findIndex((s) => s.situacao === f.situacao)}
          aoMudar={(i) => mudar({ situacao: i < 0 ? '' : opcoes[i].situacao })}
        />
        {filtros}
        {linhas.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nada com esse filtro</b>
            Mude a busca, o tipo ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<PrazoNaTela>
            legenda="Prazos das pessoas"
            linhas={linhas}
            chave={(l) => l.id}
            nome={(l) => `${l.quem}, ${l.titulo}`}
            colunas={[
              { titulo: 'Pessoa', celula: (l) => <NomeComApoio nome={l.quem} apoio={l.meta} /> },
              { titulo: 'O prazo', inteira: true, classe: 'min-w-56', celula: (l) => <NomeComApoio nome={l.titulo} apoio={l.sub} /> },
              {
                titulo: 'Situação',
                celula: (l) => (
                  <span className="inline-flex flex-wrap justify-end gap-1 lg:justify-start">
                    <SeloDoPrazo tom={NA_SITUACAO[l.situacao].tom}>{NA_SITUACAO[l.situacao].nome}</SeloDoPrazo>
                    {l.marca && <SeloDoPrazo tom="neu">{l.marca}</SeloDoPrazo>}
                    {l.adiadoAte && <SeloDoPrazo tom="info">Lembrar em {diaCurto(l.adiadoAte)}</SeloDoPrazo>}
                  </span>
                ),
              },
              { titulo: 'Último dia seguro', celula: (l) => <Dia d={l.seguro} falta={l.situacao === 'falta'} /> },
              { titulo: 'A data', celula: (l) => <Dia d={l.data} falta={l.situacao === 'falta'} /> },
            ]}
            acoes={(l) => [
              l.tipo === 'falta' && estado.d.podeGravar
                ? { rotulo: 'Completar', icone: Pencil, aoClicar: () => setAberta({ id: l.id }), tom: 'primaria' }
                : { rotulo: 'Abrir', icone: FolderOpen, aoClicar: () => setAberta({ id: l.id }), tom: 'primaria' },
            ]}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {d && <OQuePede d={d} aoAbrir={(id) => setAberta({ id })} />}
      {d && d.podeGravar && d.dados.faltam > 0 && (
        <Faixa tom="ouro" titulo={`Faltam dados de ${plural(d.dados.faltam, 'pessoa', 'pessoas')}`}>
          <p>Sem eles, o Regem não conta os prazos dela{d.dados.faltam > 1 ? 's' : ''}.</p>
          <Button type="button" variant="outline" size="sm" className="mt-2 h-auto min-h-10 whitespace-normal" onClick={() => setVista({ v: 'dados' })}>
            Completar os dados
          </Button>
        </Faixa>
      )}
      <TituloLista id={TITULO} titulo="Prazos" total={d?.contagem.todos ?? 0} mostrando={d?.linhas.length ?? 0} um="prazo" varios="prazos" semLeitura={!d}>
        {conhecida?.podeGravar && (
          <>
            <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setPai(true)}>
              Anotar a licença do pai
            </Button>
            <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setVista({ v: 'dados' })}>
              Dados das pessoas
            </Button>
          </>
        )}
        {conhecida?.comValores && (
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setVista({ v: 'desligar' })}>
            Antes de desligar
          </Button>
        )}
      </TituloLista>
      {corpo}
      {d && <ForaDaListaDosPrazos itens={d.foraDaLista} />}
      {conhecida && !conhecida.comValores && <p className={`break-words text-sm ${texto2}`}>Salário, piso e custo de desligar são só do presidente. Aqui aparecem as datas da sua loja.</p>}
      {gaveta}
      {pai && (
        <LicencaDoPai
          voltarPara={TITULO}
          aoFechar={() => setPai(false)}
          aoGravar={(linha, inicial) => {
            setPai(false);
            recarregar();
            if (inicial) setAberta({ id: linha, inicial });
          }}
        />
      )}
    </div>
  );
}
