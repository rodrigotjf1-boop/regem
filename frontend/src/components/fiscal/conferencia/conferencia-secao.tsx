'use client';

import { useEffect, useRef, useState } from 'react';
import { useLeitura, type Leitura } from '@/components/relatorios/leitura';
import { AvisoDeAtualizacao } from '@/components/relatorios/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros as CaixaDeFiltros, SituacoesContadas, TituloLista, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import {
  SEM_FILTROS,
  consultaDaLista,
  enderecoDaAba,
  fraseForaDeVenda,
  nadaAConferir,
  situacoesNaTela,
  totalDe,
  type Campo,
  type Conferencia,
  type Filtros,
  type ItemDaLista,
  type ParaCorrigirJunto,
  type ParaMandar,
  type Perguntado,
} from '@/lib/conferencia-fiscal';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { BlocoDaBebida } from './bebida-em-janeiro';
import { DialogoCorrigirVarios } from './dialogo-corrigir-varios';
import { DialogoMandar } from './dialogo-mandar';
import { DialogoResposta } from './dialogo-resposta';
import { GavetaDaNotaDeTeste } from './gaveta-da-nota-de-teste';
import { GavetaDoProduto } from './gaveta-do-produto';
import { ListaDaConferencia } from './lista-da-conferencia';
import { BlocoNotaDeMarco } from './nota-de-marco';
import { OQuePede } from './o-que-pede';
import { OQueQuerDizer } from './o-que-quer-dizer';

// NOTAS FISCAIS › CONFERÊNCIA (protótipo `mockups/regem-fiscal-do-restaurante.html`, FR-1 a FR-5, FR-10 e FR-12). O servidor confere todos
// os produtos à venda a cada leitura; aqui só aparece o que ele achou. As contagens, a ordem, as frases e quem pode o quê vêm dele (V74):
// o gerente recebe a lista sem valores e sem ação, e só a loja dele em "A nota de 01/03/2027".

const TITULO = 'conferencia-titulo';
/** Mais que isto numa resposta só não cabe numa conferência atenta: os demais aparecem quando estes forem respondidos. */
const PAGINAS_DA_RESPOSTA = 6;

/** A conferência e a hora em que ela chegou. */
type Lida = Conferencia & { em: Date };
type Aberto = { id: string; nome: string | null };
/** O diálogo fica com a lista do clique: a releitura por baixo não troca o que a pessoa está conferindo (V141). */
type Dialogo =
  | { tipo: 'mandar'; lote: ParaMandar }
  | { tipo: 'corrigir'; lote: ParaCorrigirJunto }
  | { tipo: 'resposta'; perguntados: Perguntado[] };

export function ConferenciaSecao({ presidente, produtoInicial, aoAbrirAjustes }: {
  presidente: boolean;
  /** `?produto=<id>`: o atalho do cadastro do produto e do Mister. */
  produtoInicial: string | null;
  /** Nula quando a tela não tem a parte dos ajustes. */
  aoAbrirAjustes: (() => void) | null;
}) {
  const [filtros, setFiltros] = useState<Filtros>(SEM_FILTROS);
  const [digitada, setDigitada] = useState('');
  const [pagina, setPagina] = useState(1);
  const [recarga, setRecarga] = useState(0);
  const [aberto, setAberto] = useState<Aberto | null>(produtoInicial ? { id: produtoInicial, nome: null } : null);
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  /** A loja da nota de teste aberta. */
  const [teste, setTeste] = useState<{ id: string; nome: string } | null>(null);

  // A chave é o filtro: as linhas de um filtro nunca aparecem sob outro (V64). As contagens e o resumo não dependem dele — ficam os da
  // última leitura boa enquanto a lista do filtro novo não chega.
  const leitura = useLeitura<Lida>(
    async () => ({ ...(await apiConferenciaFiscal.lista(filtros, pagina)), em: new Date() }),
    `lista${consultaDaLista(filtros, pagina)}`,
    true,
    recarga,
  );
  const ultima = useRef<Lida | null>(null);
  if (leitura.dados) ultima.current = leitura.dados;
  const geral = leitura.dados ?? ultima.current;

  const filtrar = (f: Partial<Filtros>) => {
    setFiltros((a) => ({ ...a, ...f }));
    setPagina(1);
  };
  // A busca espera a pessoa parar de digitar: uma leitura, não uma por letra.
  useEffect(() => {
    const busca = digitada.trim();
    if (busca === filtros.busca) return;
    const espera = setTimeout(() => {
      setFiltros((a) => ({ ...a, busca }));
      setPagina(1);
    }, 300);
    return () => clearTimeout(espera);
  }, [digitada, filtros.busca]);
  /** Um atalho do alto da tela ("Ver os 4"): troca o filtro inteiro e leva a pessoa à lista. */
  const irParaALista = (f: Filtros) => {
    setDigitada(f.busca);
    filtrar(f);
    const titulo = document.getElementById(TITULO);
    titulo?.focus();
    titulo?.scrollIntoView({ block: 'start' });
  };

  const mudou = () => setRecarga((n) => n + 1);
  const abrir = (a: Aberto | null) => {
    setAberto(a);
    window.history.replaceState(null, '', enderecoDaAba('conferencia', a?.id));
  };

  const contador = geral?.contador ?? null;
  const comum = { aoFechar: () => setDialogo(null), aoMudar: mudou, voltarPara: TITULO };

  return (
    // A gaveta e os diálogos ficam FORA do espaçamento (não são portais) e num lugar só: a tela que troca por baixo não os remonta.
    <div>
      <div className="space-y-4">
        {leitura.semAcesso ? (
          <Card className="p-4 text-sm" role="alert">
            O seu perfil não abre a conferência fiscal.
          </Card>
        ) : geral ? (
          <Conteudo
            geral={geral}
            leitura={leitura}
            presidente={presidente}
            recarga={recarga}
            filtros={filtros}
            digitada={digitada}
            aoDigitar={setDigitada}
            aoFiltrar={filtrar}
            aoIrParaALista={irParaALista}
            aoMudarPagina={setPagina}
            aoAbrir={(i) => abrir({ id: i.id, nome: i.nome })}
            aoAbrirAjustes={aoAbrirAjustes}
            aoPedir={setDialogo}
            aoAbrirTeste={setTeste}
            aoMudar={mudou}
          />
        ) : leitura.erro ? (
          <ErroDaConferencia motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
        ) : (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Conferindo os produtos…
            </p>
            <SkeletonList rows={5} />
          </div>
        )}
      </div>
      {aberto && (
        <GavetaDoProduto key={aberto.id} id={aberto.id} nome={aberto.nome} contador={contador} recarga={recarga} aoFechar={() => abrir(null)} aoMudar={mudou} />
      )}
      {teste && (
        <GavetaDaNotaDeTeste
          key={teste.id}
          loja={teste}
          recarga={recarga}
          aoFechar={() => setTeste(null)}
          aoMudar={mudou}
          aoAbrirProduto={(p) => {
            setTeste(null);
            abrir(p);
          }}
        />
      )}
      {dialogo?.tipo === 'mandar' && <DialogoMandar itens={dialogo.lote.itens} mensagem={dialogo.lote.mensagem} contador={contador} {...comum} />}
      {dialogo?.tipo === 'corrigir' && <DialogoCorrigirVarios lote={dialogo.lote} {...comum} />}
      {dialogo?.tipo === 'resposta' && <DialogoResposta perguntados={dialogo.perguntados} contador={contador} {...comum} />}
    </div>
  );
}

function ErroDaConferencia({ motivo, aoTentar, ocupado }: { motivo: string; aoTentar: () => void; ocupado: boolean }) {
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4 text-sm" role="alert">
      <span className="min-w-0 flex-1 basis-60">
        Não consegui abrir a conferência agora. A emissão das notas não depende dela e continua funcionando. {motivo}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={aoTentar} disabled={ocupado}>
        {ocupado ? 'Tentando…' : 'Tentar de novo'}
      </Button>
    </Card>
  );
}

function Conteudo({
  geral, leitura, presidente, recarga, filtros, digitada, aoDigitar, aoFiltrar, aoIrParaALista, aoMudarPagina, aoAbrir, aoAbrirAjustes, aoPedir, aoAbrirTeste,
  aoMudar,
}: {
  geral: Lida;
  leitura: Leitura<Lida>;
  presidente: boolean;
  recarga: number;
  filtros: Filtros;
  digitada: string;
  aoDigitar: (v: string) => void;
  aoFiltrar: (f: Partial<Filtros>) => void;
  aoIrParaALista: (f: Filtros) => void;
  aoMudarPagina: (p: number) => void;
  aoAbrir: (i: ItemDaLista) => void;
  aoAbrirAjustes: (() => void) | null;
  aoPedir: (d: Dialogo) => void;
  aoAbrirTeste: (loja: { id: string; nome: string }) => void;
  aoMudar: () => void;
}) {
  const { dados } = leitura;
  const situacoes = situacoesNaTela(geral.situacoes, filtros.situacao);
  const fora = fraseForaDeVenda(geral.foraDeVenda);
  const n = geral.produtosAVenda;
  const limpar = () => {
    aoDigitar('');
    aoFiltrar(SEM_FILTROS);
  };
  return (
    <>
      <p className={`flex items-start gap-2 text-sm ${texto2}`} role="status">
        <span className="mt-1.5 h-2 w-2 flex-none rounded-full bg-ok" aria-hidden="true" />
        <span className="min-w-0">
          Conferido em {dataHoraNaLoja(geral.em)} · {n} {n === 1 ? 'produto' : 'produtos'} à venda · regras lidas em{' '}
          {geral.regrasLidasEm.split('-').reverse().join('/')}
        </span>
      </p>
      {leitura.falhaAoAtualizar && (
        <AvisoDeAtualizacao oQue="a conferência" motivo={leitura.falhaAoAtualizar} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        <BlocoNotaDeMarco recarga={recarga} aoFiltrar={aoIrParaALista} aoAbrirTeste={presidente ? aoAbrirTeste : null} />
        <OQuePede resumo={geral.resumo} aoFiltrar={aoIrParaALista} />
        {presidente && <BlocoDaBebida recarga={recarga} />}
      </div>

      {nadaAConferir(geral) ? (
        <TudoCerto n={n} />
      ) : (
        <section className="space-y-3" aria-labelledby={TITULO}>
          <TituloLista
            id={TITULO}
            titulo="Produtos a conferir"
            total={totalDe(geral.situacoes, 'todos')}
            mostrando={dados?.total ?? 0}
            um="produto"
            varios="produtos"
            semLeitura={!dados}
          >
            {presidente && <AcoesDaLista geral={geral} aoPedir={aoPedir} aoMudar={aoMudar} />}
            {aoAbrirAjustes && (
              <Button type="button" variant="outline" onClick={aoAbrirAjustes}>
                Ajustes
              </Button>
            )}
          </TituloLista>
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: totalDe(geral.situacoes, 'todos') }}
            opcoes={situacoes.map((s) => ({ rotulo: s.rotulo, n: s.total, tom: s.chave === 'trava' ? 'critico' : s.chave === 'combina' ? 'aviso' : undefined }))}
            valor={situacoes.findIndex((s) => s.chave === filtros.situacao)}
            aoMudar={(i) => aoFiltrar({ situacao: i < 0 ? 'todos' : situacoes[i].chave })}
          />
          <CaixaDeFiltros>
            <FiltroBusca id="conferencia-busca" valor={digitada} aoMudar={aoDigitar} placeholder="Produto ou código" />
            {/* Um filtro só: no celular ele fica com a linha inteira, senão a opção aparece cortada. */}
            <div className="col-span-2 min-w-0 md:col-span-1">
              <FiltroSelect
                id="conferencia-campo"
                rotulo="O que não confere"
                todos="Tudo o que não confere"
                opcoes={geral.campos.map((c) => ({ v: c.chave, rotulo: c.rotulo }))}
                valor={filtros.campo}
                aoMudar={(v) => aoFiltrar({ campo: v as Campo | '' })}
              />
            </div>
          </CaixaDeFiltros>
          {dados ? (
            <ListaDaConferencia dados={dados} aoAbrir={aoAbrir} aoLimpar={limpar} aoMudarPagina={aoMudarPagina} />
          ) : leitura.erro ? (
            <ErroDaConferencia motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
          ) : (
            <SkeletonList rows={4} />
          )}
        </section>
      )}
      {fora && <p className={`text-sm ${texto2}`}>{fora}</p>}
      <OQueQuerDizer situacoes={geral.situacoes} campos={geral.campos} />
    </>
  );
}

function TudoCerto({ n }: { n: number }) {
  return (
    <Card className="space-y-1 p-6 text-center text-sm">
      <h2 id={TITULO} tabIndex={-1} className="font-display text-lg font-bold outline-none">
        {n === 0 ? 'Nenhum produto à venda' : n === 1 ? 'O produto à venda está certo' : `Os ${n} produtos à venda estão certos`}
      </h2>
      <p className={texto2}>
        {n === 0
          ? 'Quando houver um produto à venda, ele é conferido aqui.'
          : `${n === 1 ? 'Ele não trava a nota e combina com a família dele.' : 'Nenhum trava a nota, e todos combinam com a família deles.'} O Regem confere de novo cada vez que esta tela abre.`}
      </p>
    </Card>
  );
}

/** O que só o presidente faz com a lista inteira: mandar, marcar o que o contador respondeu e corrigir os confirmados. */
function AcoesDaLista({ geral, aoPedir, aoMudar }: { geral: Conferencia; aoPedir: (d: Dialogo) => void; aoMudar: () => void }) {
  const { mandarAgora, corrigirJunto } = geral;
  const [abrindo, setAbrindo] = useState(false);
  const naTela = useRef(true);
  useEffect(() => {
    naTela.current = true;
    return () => {
      naTela.current = false;
    };
  }, []);

  // Os que estão com o contador vêm de uma leitura própria: a lista da tela pode estar noutro filtro ou noutra página.
  const marcarRespostas = async () => {
    if (abrindo) return;
    setAbrindo(true);
    try {
      const perguntados = new Map<string, Perguntado>();
      for (let pagina = 1, paginas = 1; pagina <= Math.min(paginas, PAGINAS_DA_RESPOSTA); pagina++) {
        const lida = await apiConferenciaFiscal.lista({ ...SEM_FILTROS, situacao: 'contador' }, pagina);
        paginas = lida.paginas;
        for (const i of lida.itens) perguntados.set(i.id, { id: i.id, versao: i.versao, nome: i.nome, trava: i.trava, proposta: i.mudancas });
      }
      if (!naTela.current) return;
      if (perguntados.size) aoPedir({ tipo: 'resposta', perguntados: [...perguntados.values()] });
      else aoMudar();
    } catch (e) {
      if (naTela.current) toast.error(handleApiError(e, 'Não consegui abrir os que estão com o contador agora.'));
    } finally {
      setAbrindo(false);
    }
  };

  const comprido = 'h-auto min-h-11 whitespace-normal';
  return (
    <>
      <Button type="button" className={comprido} disabled={!mandarAgora} onClick={() => mandarAgora && aoPedir({ tipo: 'mandar', lote: mandarAgora })}>
        Mandar ao contador
      </Button>
      {corrigirJunto && (
        <Button type="button" variant="outline" className={comprido} onClick={() => aoPedir({ tipo: 'corrigir', lote: corrigirJunto })}>
          {corrigirJunto.total === 1 ? 'Corrigir o que ele confirmou' : 'Corrigir os que ele confirmou'}
        </Button>
      )}
      {!!geral.contador?.esperando && (
        <Button type="button" variant="outline" className={comprido} disabled={abrindo} onClick={() => void marcarRespostas()}>
          {abrindo ? 'Abrindo…' : 'Marcar o que ele respondeu'}
        </Button>
      )}
    </>
  );
}
