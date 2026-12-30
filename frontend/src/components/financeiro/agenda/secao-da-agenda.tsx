'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  agendaLigada,
  filtrou,
  nomeComEscopo,
  SEM_FILTRO,
  SITUACOES,
  TOM_DA_SITUACAO,
  TOM_DO_CHIP,
  TOM_DO_FILTRO,
  valorEscrito,
  type ComGuia,
  type FiltroDaAgenda,
  type ListaDaAgenda,
  type ObrigacaoNaLista,
  type Situacao,
} from '@/lib/agenda-obrigacoes';
import { diaBr } from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '../contas/leitura';
import { TelaDeAjustes } from './ajustes-da-agenda';
import { PedeVoceComOEscritorio } from './do-pacote';
import { GavetaDaGuia } from './gaveta-da-guia';
import { GavetaDaObrigacao } from './gaveta-da-obrigacao';
import { GavetaDoEscritorio } from './gaveta-do-escritorio';
import { GavetaDoMes } from './gaveta-do-mes';
import type { PortaDaAgenda } from './porta';
import { CaixaDiaADia, LembreteDoDecimo, OQueFalta, OQuePedeVoce, PerguntasDeUmaVez, QuantoGuardar } from './quadros';

// FINANCEIRO › IMPOSTOS E OBRIGAÇÕES (protótipo `mockups/regem-agenda-obrigacoes.html`, aba "A agenda"; AO-1 a AO-16). O modelo do Estoque:
// o que pede a pessoa e o dinheiro no alto, as situações contadas no SERVIDOR (que filtram), a busca, o período, quem faz e a loja, e
// "Abrir" mostra a obrigação numa gaveta. A data, a situação e as frases vêm prontas dele; o gerente recebe só o que é da loja dele. Uma
// gaveta por vez: "Enviar a guia" fecha a da obrigação, e a volta é pela mesma porta.

const NAO_ABRIU = 'Não consegui abrir a agenda agora. Os avisos obrigatórios do último dia seguro continuam saindo pelo Mister.';
const UM_ID = /^[\w.-]{3,80}$/;
const mesmoFiltro = (a: FiltroDaAgenda, b: FiltroDaAgenda) => (Object.keys(SEM_FILTRO) as (keyof FiltroDaAgenda)[]).every((k) => a[k] === b[k]);

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** `filtro`: aquele com que a lista foi LIDA (V64). `velha`: a releitura falhou, e a lista é a de antes. */
  | { tipo: 'pronto'; dados: ListaDaAgenda; filtro: FiltroDaAgenda; velha?: string };
type Gaveta = { qual: 'obrigacao'; id: string } | { qual: 'guia'; inicial?: ComGuia } | { qual: 'escritorio'; id: string } | { qual: 'mes'; mes: string; nome: string };

function NaoAbriu({ msg, tentar }: { msg: string; tentar: () => void }) {
  return (
    <Card className="p-4">
      <Falhou msg={msg} tentar={tentar} />
    </Card>
  );
}
function Carregando() {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        Carregando a agenda…
      </p>
      <SkeletonList rows={4} />
    </div>
  );
}

/** O dinheiro, só para o presidente. A leitura do caixa marca também as linhas da lista que ele não cobre. */
function ODinheiro({ vez, aoAbrir, aoAjustes, aoSaber }: { vez: number; aoAbrir: (id: string) => void; aoAjustes: () => void; aoSaber: (naoCobre: string[]) => void }) {
  const decimo = useLeitura(apiAgenda.decimoTerceiro, vez, 'Não consegui fazer a conta do 13º agora.');
  const caixa = useLeitura(apiAgenda.caixa, vez, 'Não consegui montar o caixa agora.');
  const naoCobre = caixa.l.tipo === 'ok' ? caixa.l.v.conta?.naoCobre : undefined;
  useEffect(() => aoSaber(naoCobre ?? []), [aoSaber, naoCobre]);
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <QuantoGuardar l={decimo.l} tentar={decimo.carregar} aoAbrir={aoAbrir} aoAjustes={aoAjustes}>
        {decimo.l.tipo === 'ok' && decimo.l.v.conta && <LembreteDoDecimo lembrete={decimo.l.v.lembrete} aoMudar={decimo.carregar} />}
      </QuantoGuardar>
      <CaixaDiaADia l={caixa.l} tentar={caixa.carregar} aoAbrir={aoAbrir} aoAjustes={aoAjustes} />
    </div>
  );
}

/** A aba, com a porta: enquanto ela não respondeu ou não abriu, a página não espera por ela. */
export function AbaDaAgenda({ porta, primeira, tentar, comPacote, aoVerNasContas }: {
  porta: PortaDaAgenda;
  /** A lista que a porta já leu, uma vez só. */
  primeira: () => ListaDaAgenda | null;
  tentar: () => void;
  /** O pacote do contador está ligado e quem olha é o presidente: as guias que o escritório manda pela página dele se conferem aqui. */
  comPacote: boolean;
  aoVerNasContas: (contaId: string | null) => void;
}) {
  if (porta.tipo === 'erro') return <NaoAbriu msg={porta.msg} tentar={tentar} />;
  if (porta.tipo !== 'ligada') return <Carregando />;
  return <SecaoDaAgenda primeira={primeira} aoDesligar={tentar} comPacote={comPacote} aoVerNasContas={aoVerNasContas} />;
}

function SecaoDaAgenda({ primeira, aoDesligar, comPacote, aoVerNasContas }: {
  primeira: () => ListaDaAgenda | null;
  aoDesligar: () => void;
  comPacote: boolean;
  aoVerNasContas: (contaId: string | null) => void;
}) {
  const [estado, setEstado] = useState<Estado>(() => {
    const dados = primeira();
    return dados ? { tipo: 'pronto', dados, filtro: SEM_FILTRO } : { tipo: 'carregando' };
  });
  const jaLida = useRef(estado.tipo === 'pronto');
  const [f, setF] = useState<FiltroDaAgenda>(SEM_FILTRO);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [gaveta, setGaveta] = useState<Gaveta | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const [naoCobre, setNaoCobre] = useState<string[]>([]);
  const ler = useRef(soAMaisNova()).current;
  const desligou = useRef(aoDesligar);
  desligou.current = aoDesligar;
  // Os filtros, os quadros e os botões da última leitura boa continuam na tela quando uma leitura falha.
  const base = useRef<ListaDaAgenda | null>(estado.tipo === 'pronto' ? estado.dados : null);
  const mudar = (campos: Partial<FiltroDaAgenda>) => setF((a) => ({ ...a, pagina: 1, ...campos }));

  // O link de um aviso ou de "Para você" abre `/financeiro?obrigacao=<id>` com a gaveta (a que a pessoa não vê volta como "não está aqui"),
  // o de uma guia que o escritório mandou, `?chegou=<id>`, e o de outra tela, `?impostos=ajustes`.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const [id, chegou] = [q.get('obrigacao'), q.get('chegou')];
    if (id && UM_ID.test(id)) setGaveta({ qual: 'obrigacao', id });
    else if (chegou && UM_ID.test(chegou)) setGaveta({ qual: 'escritorio', id: chegou });
    else if (q.get('impostos') === 'ajustes') setAjustes(true);
  }, []);
  const limparEndereco = () => {
    const q = new URLSearchParams(window.location.search);
    if (q.has('obrigacao') || q.has('chegou') || q.has('impostos')) window.history.replaceState(null, '', window.location.pathname);
  };
  const abrir = (id: string) => setGaveta({ qual: 'obrigacao', id });
  const fechar = () => {
    setGaveta(null);
    limparEndereco();
  };

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, pagina: 1, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);

  useEffect(() => {
    if (jaLida.current) {
      jaLida.current = false;
      return;
    }
    setLendo(true);
    void ler(
      () => apiAgenda.listar(f),
      (r) => {
        if (!agendaLigada(r)) return desligou.current();
        base.current = r;
        setEstado({ tipo: 'pronto', dados: r, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, NAO_ABRIU);
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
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
    setF(SEM_FILTRO);
  };

  const dados = estado.tipo === 'pronto' ? estado.dados : null;
  const conhecida = dados ?? base.current;
  const presidente = !!conhecida?.presidente;
  const irAosAjustes = () => {
    fechar();
    setAjustes(true);
  };
  const daGaveta = gaveta && (
    <>
      {gaveta.qual === 'obrigacao' && (
        <GavetaDaObrigacao
          key={gaveta.id}
          id={gaveta.id}
          aoFechar={fechar}
          aoMudar={recarregar}
          aoEnviarGuia={(inicial) => setGaveta({ qual: 'guia', inicial })}
          aoVerNasContas={aoVerNasContas}
          aoAjustes={irAosAjustes}
        />
      )}
      {gaveta.qual === 'guia' && conhecida && (
        <GavetaDaGuia comGuia={conhecida.comGuia} inicial={gaveta.inicial} hoje={conhecida.hoje} aoFechar={fechar} aoMudar={recarregar} aoAbrir={abrir} aoAjustes={irAosAjustes} />
      )}
      {gaveta.qual === 'escritorio' && conhecida && comPacote && (
        <GavetaDoEscritorio key={gaveta.id} id={gaveta.id} comGuia={conhecida.comGuia} hoje={conhecida.hoje} aoFechar={fechar} aoMudar={recarregar} aoAbrir={abrir} aoAjustes={irAosAjustes} />
      )}
      {gaveta.qual === 'mes' && <GavetaDoMes key={gaveta.mes} mes={gaveta.mes} nome={gaveta.nome} aoFechar={fechar} aoMudar={recarregar} aoAjustes={irAosAjustes} />}
    </>
  );
  if (ajustes && presidente)
    return (
      <>
        <TelaDeAjustes
          vez={vez}
          aoVoltar={() => {
            setAjustes(false);
            limparEndereco();
            recarregar();
          }}
          aoAbrirMes={(m) => setGaveta({ qual: 'mes', ...m })}
        />
        {daGaveta}
      </>
    );

  // A situação que não existe na lista (a "Confirmada no governo", enquanto a consulta oficial não está em uso) não vira filtro.
  const opcoes = (dados?.filtros ?? []).filter((x) => x.situacao !== 'todas' && (x.situacao !== 'confirmada' || x.n > 0));
  const todas = dados?.filtros.find((x) => x.situacao === 'todas')?.n ?? 0;
  const vazia = estado.tipo === 'pronto' && todas === 0 && !filtrou(estado.filtro);
  const escolha = (id: string, rotulo: string, todos: string, de: ListaDaAgenda['quem'], campo: 'quem' | 'loja') =>
    de.length > 0 && <FiltroSelect id={id} rotulo={rotulo} todos={todos} opcoes={de.map((o) => ({ v: o.valor, rotulo: o.nome }))} valor={f[campo]} aoMudar={(v) => mudar({ [campo]: v })} />;
  const filtros = conhecida && (
    <Filtros>
      <FiltroBusca id="agenda-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar obrigação" />
      <FiltroSelect id="agenda-periodo" rotulo="Período" opcoes={conhecida.periodos.map((o) => ({ v: o.valor, rotulo: o.nome }))} valor={f.periodo} aoMudar={(periodo) => mudar({ periodo })} />
      {escolha('agenda-quem', 'Quem faz', 'Todos fazem', conhecida.quem, 'quem')}
      {escolha('agenda-loja', 'Loja', 'Empresa e lojas', conhecida.lojas, 'loja')}
    </Filtros>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando') corpo = <Carregando />;
  else if (estado.tipo === 'erro')
    corpo = (
      <div className="space-y-3">
        {filtros}
        <NaoAbriu msg={estado.msg} tentar={recarregar} />
      </div>
    );
  else if (vazia)
    corpo = presidente ? (
      <EmptyState
        title="A agenda ainda está vazia"
        description="Ela nasce do regime de imposto da empresa e de quem está na folha. Com o contador nos ajustes, o Regem monta o mês e manda a ele conferir."
        action={
          <Button type="button" onClick={irAosAjustes}>
            Ir aos ajustes
          </Button>
        }
      />
    ) : (
      <EmptyState title="A agenda ainda está vazia" description="O salário, o 13º e a taxa da prefeitura da sua loja aparecem aqui." />
    );
  else {
    const d = estado.dados;
    corpo = (
      <div className={cn('space-y-3', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && <NaoAbriu msg={`${estado.velha} A lista é a da leitura de antes.`} tentar={recarregar} />}
        <SituacoesContadas
          todas={{ rotulo: 'Todas', n: todas }}
          opcoes={opcoes.map((o) => ({ rotulo: o.nome, n: o.n, tom: TOM_DO_FILTRO[o.situacao as Situacao] }))}
          valor={opcoes.findIndex((o) => o.situacao === f.situacao)}
          aoMudar={(i) => mudar({ situacao: i < 0 ? 'todas' : opcoes[i].situacao })}
        />
        {filtros}
        {d.itens.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhuma obrigação nesta situação</b>
            Mude a situação, a busca ou o período.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<ObrigacaoNaLista>
            legenda="Impostos e obrigações"
            linhas={d.itens}
            chave={(o) => o.id}
            nome={nomeComEscopo}
            colunas={[
              { titulo: 'Obrigação', celula: (o) => <NomeComApoio nome={o.nome} apoio={[o.sub, o.escopo].filter(Boolean).join(' · ')} /> },
              {
                titulo: 'Situação',
                celula: (o) => (
                  <span className="inline-flex flex-wrap justify-end gap-1 lg:justify-start">
                    <Selo tom={TOM_DA_SITUACAO[o.situacao]} quebrar>
                      {o.rotulo}
                    </Selo>
                    {o.chips.map((x) => (
                      <Selo key={x.tipo} tom={TOM_DO_CHIP[x.tipo]} quebrar>
                        {x.nome}
                      </Selo>
                    ))}
                    {naoCobre.includes(o.id) && (
                      <Selo tom="critico" quebrar>
                        O caixa não cobre
                      </Selo>
                    )}
                  </span>
                ),
              },
              { titulo: 'Valor', celula: (o) => <span className={o.valorCentavos === null ? texto2 : 'whitespace-nowrap font-mono'}>{valorEscrito(o)}</span> },
              {
                titulo: 'Data',
                celula: (o) => (
                  <span className="block">
                    <span className="font-mono">{diaBr(o.vence)}</span>
                    <span className={`block text-xs ${texto2}`}>{o.quando}</span>
                  </span>
                ),
              },
              { titulo: 'Quem faz', celula: (o) => o.quemCurto },
            ]}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (o) => abrir(o.id), tom: 'primaria' }]}
          />
        )}
        {d.total > d.porPagina && (
          <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas da agenda">
            <span className={texto2}>
              Página {d.pagina} de {Math.ceil(d.total / d.porPagina)}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={d.pagina <= 1} onClick={() => mudar({ pagina: d.pagina - 1 })}>
                Anterior
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={d.pagina * d.porPagina >= d.total} onClick={() => mudar({ pagina: d.pagina + 1 })}>
                Próxima
              </Button>
            </span>
          </nav>
        )}
        {!d.veValores && <p className={`break-words text-sm ${texto2}`}>Os valores seguem a permissão &quot;Ver valores em R$&quot; do perfil, como em Contas a pagar.</p>}
      </div>
    );
  }

  const mes = conhecida?.mesParaOContador;
  return (
    <div className="space-y-4">
      {conhecida && <p className={`break-words text-sm ${texto2}`}>{conhecida.cabecalho.join(' · ')}</p>}
      {conhecida && <OQueFalta faltam={conhecida.faltam} aoAbrir={abrir} aoAjustes={irAosAjustes} />}
      {conhecida &&
        !vazia &&
        (comPacote ? <PedeVoceComOEscritorio vez={vez} pede={conhecida.pede} aoAbrir={abrir} aoConferir={(id) => setGaveta({ qual: 'escritorio', id })} /> : <OQuePedeVoce pede={conhecida.pede} aoAbrir={abrir} />)}
      {conhecida && <PerguntasDeUmaVez perguntas={conhecida.perguntas} aoResponder={recarregar} />}
      {presidente && !vazia && <ODinheiro vez={vez} aoAbrir={abrir} aoAjustes={irAosAjustes} aoSaber={setNaoCobre} />}
      <TituloLista id="agenda-titulo" titulo="Impostos e obrigações" total={todas} mostrando={dados?.total ?? 0} um="obrigação" varios="obrigações" semLeitura={!dados}>
        {presidente && (
          <>
            {!!conhecida?.comGuia.length && (
              <Button type="button" onClick={() => setGaveta({ qual: 'guia' })}>
                Enviar a guia
              </Button>
            )}
            {mes && (
              <Button type="button" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={() => setGaveta({ qual: 'mes', ...mes })}>
                Mandar {mes.nome} ao contador
              </Button>
            )}
            <Button type="button" variant="outline" onClick={irAosAjustes}>
              Ajustes
            </Button>
          </>
        )}
      </TituloLista>
      {corpo}
      {conhecida && (
        <details className="rounded-lg border border-border bg-card p-3 text-sm">
          <summary className="min-h-6 cursor-pointer font-semibold">O que cada situação quer dizer</summary>
          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)]">
            {SITUACOES.flatMap((s) => conhecida.legenda.filter((x) => x.situacao === s)).map((x) => (
              <div key={x.situacao} className="contents">
                <dt>
                  <Selo tom={TOM_DA_SITUACAO[x.situacao]} quebrar>
                    {x.nome}
                  </Selo>
                </dt>
                <dd className={`min-w-0 break-words pb-1 sm:pb-0 ${texto2}`}>{x.texto}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {daGaveta}
    </div>
  );
}
