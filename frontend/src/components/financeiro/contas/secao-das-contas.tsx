'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiContas, type FiltroDasContas } from '@/lib/api-contas-a-pagar';
import {
  diaBr,
  emReais,
  estaLigada,
  fraseDoExtrato,
  fraseDoGerente,
  gruposDaCategoria,
  LEGENDA,
  TOM_DA_SITUACAO,
  TOM_DO_CHIP,
  type ContaNaLista,
  type FormularioDeLancar,
  type ListaDeContas,
  type ModoDeLancar,
} from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Filtros, FiltroBusca, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { AjustesDasContas } from './ajustes-das-contas';
import { GavetaDaConta } from './gaveta-da-conta';
import { GavetaDeLancar } from './gaveta-de-lancar';
import { AindaNaoChegaram, OQuePagaPrimeiro } from './quadros';

// FINANCEIRO › CONTAS A PAGAR com a conferência de quem recebe (protótipo `mockups/regem-contas-a-pagar.html`, aba "Contas a pagar";
// CB-1 a CB-15). O modelo do Estoque: o que paga primeiro e o que ainda não chegou no alto, as situações contadas no SERVIDOR (que
// filtram), a busca, a categoria e a loja, e "Abrir" mostra a conta numa gaveta. A situação, os motivos e as frases vêm prontos dele; o
// gerente recebe só a loja dele, sem aluguel nem seguro. Só aparece com a chave ligada: sem ela, a página é a de sempre.

const TITULO = 'contas-titulo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAO_ABRIU = 'Não consegui abrir as contas agora. Os avisos de vencimento e o aviso de corte continuam saindo pelo Mister.';

type Filtro = Required<FiltroDasContas>;
const TODAS: Filtro = { situacao: 'todas', busca: '', categoria: '', unidadeId: '', pagina: 1 };
const comFiltro = (f: Filtro) => f.situacao !== 'todas' || !!f.busca || !!f.categoria || !!f.unidadeId;
const mesmoFiltro = (a: Filtro, b: Filtro) => (Object.keys(TODAS) as (keyof Filtro)[]).every((k) => a[k] === b[k]);

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** `filtro`: aquele com que a lista foi LIDA (V64). `velha`: a releitura falhou, e a lista é a de antes. */
  | { tipo: 'pronto'; dados: ListaDeContas; filtro: Filtro; velha?: string };

export function SecaoDasContas({
  primeira,
  presidente,
  aoMudar,
  aoDesligar,
}: {
  /** A lista que a porta já leu, uma vez só: não se lê duas vezes ao abrir. */
  primeira: () => ListaDeContas | null;
  presidente: boolean;
  /** Uma conta mudou: os totais do alto da página precisam ser lidos de novo. */
  aoMudar: () => void;
  /** O servidor passou a responder "desligada": a página volta a ser a de sempre. */
  aoDesligar: () => void;
}) {
  const [estado, setEstado] = useState<Estado>(() => {
    const dados = primeira();
    return dados ? { tipo: 'pronto', dados, filtro: TODAS } : { tipo: 'carregando' };
  });
  const jaLida = useRef(estado.tipo === 'pronto');
  const [f, setF] = useState<Filtro>(TODAS);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [aberta, setAberta] = useState<string | null>(null);
  const [lancar, setLancar] = useState<{ modo: ModoDeLancar; inicial?: Partial<FormularioDeLancar> } | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const desligou = useRef(aoDesligar);
  desligou.current = aoDesligar;
  // As lojas e as categorias da última leitura boa: os filtros continuam na tela quando uma leitura falha.
  const base = useRef<ListaDeContas | null>(estado.tipo === 'pronto' ? estado.dados : null);
  const mudar = (campos: Partial<Filtro>) => setF((a) => ({ ...a, pagina: 1, ...campos }));

  // O "Ver a conta" de um aviso abre `/financeiro?conta=<id>` com a gaveta; a conta que a pessoa não vê volta como "não está na lista".
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('conta');
    if (id && UUID.test(id)) setAberta(id);
  }, []);
  const fecharConta = () => {
    setAberta(null);
    if (new URLSearchParams(window.location.search).has('conta')) window.history.replaceState(null, '', window.location.pathname);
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
      () => apiContas.listar(f),
      (r) => {
        if (!estaLigada(r)) return desligou.current();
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
  const mudou = () => {
    recarregar();
    aoMudar();
  };
  const limpar = () => {
    setTexto('');
    setF(TODAS);
  };
  const enviarBoleto = () => setLancar({ modo: 'boleto' });

  if (ajustes)
    return (
      <AjustesDasContas
        aoVoltar={() => {
          setAjustes(false);
          recarregar();
        }}
      />
    );

  const dados = estado.tipo === 'pronto' ? estado.dados : null;
  const conhecida = dados ?? base.current;
  const opcoes = (dados?.filtros ?? []).filter((x) => x.situacao !== 'todas');
  const todas = dados?.filtros.find((x) => x.situacao === 'todas')?.n ?? 0;
  const lojas = conhecida?.lojas ?? [];
  const valores = !!conhecida?.veValores;

  const filtros = conhecida && (
    <Filtros>
      <FiltroBusca id="contas-busca" valor={texto} aoMudar={setTexto} placeholder={valores ? 'Quem cobra, CNPJ ou valor' : 'Quem cobra ou CNPJ'} />
      <FiltroSelect id="contas-categoria" rotulo="Categoria" todos="Todas as categorias" opcoes={gruposDaCategoria(conhecida.categorias)} valor={f.categoria} aoMudar={(categoria) => mudar({ categoria })} />
      {lojas.length > 1 && (
        <FiltroSelect id="contas-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={f.unidadeId} aoMudar={(unidadeId) => mudar({ unidadeId })} />
      )}
    </Filtros>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as contas…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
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
  else if (todas === 0 && !comFiltro(estado.filtro))
    corpo = (
      <EmptyState
        title="Nenhuma conta a pagar"
        description="Mande a foto do boleto na conversa com o Mister, ou digite os números aqui. Quem recebe é conferido antes de a conta aparecer."
        action={
          <Button type="button" onClick={enviarBoleto}>
            Enviar boleto
          </Button>
        }
      />
    );
  else {
    const d = estado.dados;
    corpo = (
      <div className={cn('space-y-3', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="flex flex-wrap items-center gap-3 p-3 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60 break-words">{estado.velha} A lista é a da leitura de antes.</span>
            <Button type="button" variant="outline" size="sm" onClick={recarregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        <SituacoesContadas
          todas={{ rotulo: 'Todas', n: todas }}
          opcoes={opcoes.map((o) => {
            const tom = TOM_DA_SITUACAO[o.situacao as keyof typeof TOM_DA_SITUACAO];
            return { rotulo: o.nome, n: o.n, tom: tom === 'critico' || tom === 'aviso' ? tom : undefined };
          })}
          valor={opcoes.findIndex((o) => o.situacao === f.situacao)}
          aoMudar={(i) => mudar({ situacao: i < 0 ? 'todas' : opcoes[i].situacao })}
        />
        {filtros}
        {d.itens.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhuma conta nesta situação</b>
            Mude a situação, a busca ou a categoria.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<ContaNaLista>
            legenda="Contas a pagar"
            linhas={d.itens}
            chave={(c) => c.id}
            nome={(c) => [c.quem, c.descricao].filter(Boolean).join(', ')}
            colunas={[
              { titulo: 'Conta', celula: (c) => <NomeComApoio nome={c.quem} apoio={[c.descricao, c.loja].filter(Boolean).join(' · ')} /> },
              {
                titulo: 'Situação',
                celula: (c) => (
                  <span className="block min-w-0">
                    <span className="inline-flex flex-wrap justify-end gap-1 lg:justify-start">
                      <Selo tom={TOM_DA_SITUACAO[c.situacao]} quebrar>
                        {c.rotulo}
                      </Selo>
                      {c.chips.map((x) => (
                        <Selo key={x.tipo} tom={TOM_DO_CHIP[x.tipo]} quebrar>
                          {x.nome}
                        </Selo>
                      ))}
                    </span>
                    {c.suspeitas.length > 0 && <span className={`mt-1 block break-words text-xs ${texto2}`}>{c.suspeitas.join(' · ')}</span>}
                  </span>
                ),
              },
              ...(d.veValores ? [{ titulo: 'Valor', celula: (c: ContaNaLista) => <span className="font-mono">{c.valorCentavos != null ? emReais(c.valorCentavos) : 'Não veio'}</span> }] : []),
              {
                titulo: 'Vencimento',
                celula: (c: ContaNaLista) => (
                  <span className="block">
                    <span className={c.vencimento ? 'font-mono' : ''}>{c.vencimento ? diaBr(c.vencimento) : 'Sem vencimento'}</span>
                    {c.quando && <span className={`block text-xs ${texto2}`}>{c.quando}</span>}
                  </span>
                ),
              },
              { titulo: 'De onde veio', celula: (c: ContaNaLista) => <span className={texto2}>{c.origemNome}</span> },
            ]}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (c) => setAberta(c.id), tom: 'primaria' }]}
          />
        )}
        {d.total > d.porPagina && (
          <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas das contas">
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
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className={`break-words text-sm ${texto2}`}>
        As contas chegam pela foto, pelo recebimento e digitadas. O arquivo do banco não está em uso. {fraseDoExtrato(conhecida?.extrato ?? null)}
      </p>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OQuePagaPrimeiro vez={vez} aoAbrir={setAberta} />
        <AindaNaoChegaram vez={vez} aoEnviar={(c) => setLancar({ modo: 'boleto', inicial: { descricao: c.nome, categoria: c.categoria, lojaId: c.lojaId } })} />
      </div>
      <TituloLista id={TITULO} titulo="Contas a pagar" total={todas} mostrando={dados?.total ?? 0} um="conta" varios="contas" semLeitura={!dados}>
        <Button type="button" disabled={!conhecida} onClick={enviarBoleto}>
          Enviar boleto
        </Button>
        <Button type="button" variant="outline" disabled={!conhecida} onClick={() => setLancar({ modo: 'mao' })}>
          Lançar à mão
        </Button>
        {presidente && (
          <Button type="button" variant="outline" onClick={() => setAjustes(true)}>
            Ajustes
          </Button>
        )}
      </TituloLista>
      {corpo}
      {!presidente && conhecida && <p className={`break-words text-sm ${texto2}`}>{fraseDoGerente(lojas)}</p>}
      <details className="rounded-lg border border-border bg-card p-3 text-sm">
        <summary className="min-h-6 cursor-pointer font-semibold">O que cada situação quer dizer</summary>
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)]">
          {LEGENDA.map((x) => (
            <div key={x.nome} className="contents">
              <dt>
                <Selo tom={x.tom} quebrar>
                  {x.nome}
                </Selo>
              </dt>
              <dd className={`min-w-0 break-words pb-1 sm:pb-0 ${texto2}`}>{x.texto}</dd>
            </div>
          ))}
        </dl>
      </details>

      {aberta && (
        <GavetaDaConta key={aberta} id={aberta} presidente={presidente} categorias={conhecida?.categorias ?? []} aoFechar={fecharConta} aoMudar={mudou} aoLerDeNovo={setAberta} />
      )}
      {lancar && conhecida && (
        <GavetaDeLancar modo={lancar.modo} inicial={lancar.inicial} categorias={conhecida.categorias} lojas={lojas} aoFechar={() => setLancar(null)} aoLancar={mudou} aoAbrir={setAberta} />
      )}
    </div>
  );
}
