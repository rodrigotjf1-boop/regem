'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiSaude, type FiltroDaEquipe } from '@/lib/api-saude-trabalho';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { LIMITES, SITUACOES, type Grupo, type LinhaDaPessoa, type ListaDaEquipe, type PedeVoce } from '@/lib/saude-trabalho';
import { cn } from '@/lib/utils';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { ForaDaListaDosPrazos } from '@/components/prazos-pessoas/fora-da-lista';
import { Faixa, SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, SituacoesContadas, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDaPessoa } from './gaveta-da-pessoa';
import { GrupoDasFuncoes } from './grupo-das-funcoes';
import { MarcarNaClinica } from './marcar-na-clinica';
import { MudarOGrupo } from './mudar-o-grupo';
import { OQueCadaFuncaoPede, OQuePedeVoce } from './o-que-pede';
import { Dica } from './pecas';
import { PreencherAsDatas } from './preencher-as-datas';

// PESSOAS › SAÚDE E SEGURANÇA, a equipe (protótipo `mockups/regem-saude-e-seguranca.html`; SST-1 a SST-7), no modelo do Estoque: quem precisa
// do exame antes no alto, o que pede você, o que cada função pede, as situações contadas no SERVIDOR (que filtram), a busca, a loja e cada
// pessoa numa gaveta. O gerente recebe a equipe da loja dele. Aqui ficam só datas.

const TITULO = 'saude-titulo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Filtro = Required<FiltroDaEquipe>;
const SEM_FILTRO: Filtro = { situacao: '', loja: '', busca: '' };
const CAMPOS = Object.keys(SEM_FILTRO) as (keyof Filtro)[];
const mesmoFiltro = (a: Filtro, b: Filtro) => CAMPOS.every((k) => a[k] === b[k]);
const daBusca = (texto: string): string => texto.trim().slice(0, LIMITES.busca);

type Estado =
  | { tipo: 'lendo' }
  | { tipo: 'erro'; msg: string }
  /** `filtro`: aquele com que a lista foi LIDA (V64). `velha`: a releitura falhou de passagem, e a lista é a de antes. */
  | { tipo: 'pronto'; d: ListaDaEquipe; filtro: Filtro; velha?: string };
type Aberta = { v: 'pessoa'; id: string } | { v: 'marcar'; pessoas: string[] } | { v: 'datas' } | { v: 'funcoes' } | { v: 'grupo'; grupo: Grupo; nome: string } | null;

/** `visivel`: a página guarda esta parte montada enquanto a pessoa olha a loja ou um acidente. */
export function EquipeDaSaude({ visivel, aoVerCaso }: { visivel: boolean; aoVerCaso: (caso: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [f, setF] = useState<Filtro>(SEM_FILTRO);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [aberta, setAberta] = useState<Aberta>(null);
  const ler = useRef(soAMaisNova()).current;
  // As lojas da última leitura boa: os filtros continuam na tela quando uma leitura falha.
  const base = useRef<ListaDaEquipe | null>(null);
  const eraVisivel = useRef(visivel);
  const mudar = (campos: Partial<Filtro>) => setF((a) => ({ ...a, ...campos }));

  // O link de um aviso abre `/saude-trabalho?pessoa=<id>` com a gaveta; quem a pessoa não vê volta como "não está na equipe de hoje".
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('pessoa');
    if (id && UUID.test(id)) setAberta({ v: 'pessoa', id: id.toLowerCase() });
  }, []);
  const fechar = useCallback(() => {
    setAberta(null);
    if (new URLSearchParams(window.location.search).has('pessoa')) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === daBusca(texto) ? a : { ...a, busca: daBusca(texto) })), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiSaude.listar(f),
      (d) => {
        base.current = d;
        setEstado({ tipo: 'pronto', d, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, 'Não consegui carregar a equipe agora. Nenhuma data foi mudada.');
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
      () => setLendo(false),
    );
  }, [ler, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);
  const recarregar = useCallback(() => {
    ler.invalidar();
    setVez((n) => n + 1);
  }, [ler]);
  // De volta da loja ou de um acidente: o que se anotou lá muda o que esta parte diz.
  useEffect(() => {
    if (visivel && !eraVisivel.current) recarregar();
    eraVisivel.current = visivel;
  }, [visivel, recarregar]);
  const limpar = () => {
    setTexto('');
    setF(SEM_FILTRO);
  };

  const tocar = (p: PedeVoce) => {
    if (p.fazer === 'acidente') return void (p.caso && aoVerCaso(p.caso));
    if (p.fazer === 'marcar') setAberta({ v: 'marcar', pessoas: p.pessoas.slice(0, LIMITES.pessoasNaMensagem) });
    else if (p.fazer === 'grupos') setAberta({ v: 'funcoes' });
    else if (p.pessoas[0]) setAberta({ v: 'pessoa', id: p.pessoas[0] });
  };

  const d = estado.tipo === 'pronto' ? estado.d : null;
  const conhecida = d ?? base.current;
  // Dizer o grupo de cada função e mudar o que ele pede é só do presidente; quem só lê não muda nada.
  const manda = !!d?.presidente && d.podeGravar;
  const faltaData = !!d?.podeGravar && d.datas.semNenhuma > 0;
  const primeiraVez = !!d && d.datas.pessoas > 0 && d.datas.semNenhuma === d.datas.pessoas;
  const lojas = conhecida?.lojas ?? [];
  const filtros = conhecida && conhecida.datas.pessoas > 0 && (
    <Filtros>
      <FiltroBusca id="saude-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar pessoa ou função" />
      {lojas.length > 1 && <FiltroSelect id="saude-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={f.loja} aoMudar={(loja) => mudar({ loja })} />}
    </Filtros>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a equipe…
        </p>
        <SkeletonList rows={5} />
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
  else if (estado.d.datas.pessoas === 0)
    corpo = <EmptyState title="Ninguém da equipe por aqui" description="Quem trabalha registrado aparece quando está em Cadastros › Colaboradores, com a função e a loja." />;
  else {
    const { contagem, linhas } = estado.d;
    // Uma situação sem ninguém some do filtro, menos a que está escolhida.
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
          opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: contagem[s.situacao], tom: s.tom }))}
          valor={opcoes.findIndex((s) => s.situacao === f.situacao)}
          aoMudar={(i) => mudar({ situacao: i < 0 ? '' : opcoes[i].situacao })}
        />
        {filtros}
        {linhas.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Ninguém com esse filtro</b>
            Mude a busca, a loja ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<LinhaDaPessoa>
            legenda="Exame, treinos e equipamento de cada pessoa"
            linhas={linhas}
            chave={(l) => l.id}
            nome={(l) => l.nome}
            colunas={[
              { titulo: 'Pessoa', celula: (l) => <NomeComApoio nome={l.nome} apoio={`${l.funcao} · ${l.loja}`} /> },
              {
                titulo: 'Exame vale até',
                celula: (l) => (
                  <span className="block">
                    <span className={l.exame.data ? 'whitespace-nowrap font-mono' : undefined}>{l.exame.vale}</span>
                    {l.exame.ultimo && <span className={`block text-xs ${texto2}`}>{l.exame.ultimo}</span>}
                  </span>
                ),
              },
              { titulo: 'Treinos', classe: 'min-w-40', celula: (l) => l.treinos },
              { titulo: 'Equipamento', classe: 'min-w-36', celula: (l) => l.equipamento },
              {
                titulo: 'Situação',
                classe: 'min-w-52',
                inteira: true,
                celula: (l) => (
                  <span className="block space-y-1">
                    <SeloDoPrazo tom={l.selo.tom}>{l.selo.texto}</SeloDoPrazo>
                    {l.frase && <span className={`block break-words text-xs ${texto2}`}>{l.frase}</span>}
                  </span>
                ),
              },
            ]}
            acoes={(l) => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: () => setAberta({ v: 'pessoa', id: l.id }), tom: 'primaria' }]}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {primeiraVez ? (
        <EmptyState
          title="Nenhuma data de exame ainda"
          description="Preencha numa tela só: uma linha por pessoa, com o dia do último exame. Está no atestado que ficou com você ou com o contador. Quem entrou pela Contratação já vem pronto."
          action={
            faltaData && (
              <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => setAberta({ v: 'datas' })}>
                Preencher as datas
              </Button>
            )
          }
        />
      ) : (
        d?.faixa && (
          <Faixa tom={d.faixa.tom} titulo={d.faixa.titulo}>
            {d.faixa.texto}
          </Faixa>
        )
      )}
      {d && (d.datas.pessoas > 0 || d.pede.length > 0) && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <OQuePedeVoce d={d} aoTocar={tocar} />
          <OQueCadaFuncaoPede
            grupos={d.cadaFuncao}
            aoMudar={manda ? (g) => setAberta({ v: 'grupo', grupo: g.grupo, nome: g.nome }) : undefined}
            aoDizer={manda ? () => setAberta({ v: 'funcoes' }) : undefined}
          />
        </div>
      )}
      <TituloLista id={TITULO} titulo="Pessoas" total={d?.datas.pessoas ?? 0} mostrando={d?.linhas.length ?? 0} um="pessoa" varios="pessoas" semLeitura={!d}>
        {faltaData && !primeiraVez && (
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setAberta({ v: 'datas' })}>
            Preencher as datas
          </Button>
        )}
      </TituloLista>
      {corpo}
      {d && <ForaDaListaDosPrazos itens={d.foraDaLista} />}
      {d && <Dica>Aqui ficam só datas. O resultado de um exame e o motivo de um afastamento não têm onde ser guardados.</Dica>}
      {aberta?.v === 'pessoa' && <GavetaDaPessoa key={aberta.id} id={aberta.id} voltarPara={TITULO} aoFechar={fechar} aoMudar={recarregar} />}
      {aberta?.v === 'marcar' && <MarcarNaClinica pessoas={aberta.pessoas} voltarPara={TITULO} aoFechar={fechar} aoMudar={recarregar} />}
      {aberta?.v === 'datas' && <PreencherAsDatas voltarPara={TITULO} aoFechar={fechar} aoMudar={recarregar} />}
      {aberta?.v === 'funcoes' && <GrupoDasFuncoes voltarPara={TITULO} aoFechar={fechar} aoMudar={recarregar} />}
      {aberta?.v === 'grupo' && <MudarOGrupo key={aberta.grupo} grupo={aberta.grupo} nome={aberta.nome} voltarPara={TITULO} aoFechar={fechar} aoMudar={recarregar} />}
    </div>
  );
}
