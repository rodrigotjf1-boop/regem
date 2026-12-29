'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { reaisDe } from '@/lib/compras-prontas';
import { cotacaoDaRecusa, semPrecoAinda, type CotacaoNaTela, type FornecedorNaCotacao, type PediuCom } from '@/lib/cotacoes';
import { TOM_DO_ENVIO } from '@/lib/envio-ao-fornecedor';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Faixa, type TomDaFaixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Secao } from '@/components/financeiro/contas/pecas';
import { OEnvio, OQueEscreveu } from '../envio/envio';
import { Mandar } from '../envio/mandar';
import { AnotarPreco } from './anotar-preco';
import type { CotacaoAAbrir } from './nova-cotacao';
import { PedirCom } from './pedir-com';

// A COTAÇÃO (protótipo `mockups/regem-compras-e-fornecedores.html`, "Preços e cotação"; CF-10): o mesmo pedido de preço a até três
// fornecedores, lado a lado pelo total com o frete. A faixa e "O que olhar antes" vêm prontos do servidor e só dizem o que a conta diz:
// quem escolhe é a pessoa, e escolher deixa um pedido pronto, que ela manda depois. O que eles escrevem é para ler.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; c: CotacaoNaTela };
type Recado = { tom: TomDaFaixa; titulo: string; texto?: string; linhas?: string[] };
/** Os textos a mandar ficam os do toque: enquanto a mensagem sai, a cotação relê e já não os traz. */
type Aberto = { que: 'encerrar' } | { que: 'mandar'; ids: string[] } | { que: 'anotar' | 'pedir'; quem: string };
const RELER_MS = 5_000;
const embaixo = `block text-xs ${texto2}`;

export function GavetaDaCotacao({ abrir, podeMudar, manda, voltarPara, aoFechar, aoMudar }: {
  abrir: CotacaoAAbrir;
  /** Abre cotação, anota preço e faz o pedido pronto. */
  podeMudar: boolean;
  /** Manda mensagem ao fornecedor: o presidente e o gerente. */
  manda: boolean;
  voltarPara: string;
  aoFechar: () => void;
  /** A cotação mudou: a lista relê. */
  aoMudar: () => void;
}) {
  const { id, titulo, lida } = abrir;
  const idDoTopo = `${useId()}-topo`;
  const [estado, setEstado] = useState<Estado>(lida ? { tipo: 'pronto', c: lida } : { tipo: 'carregando' });
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [recado, setRecado] = useState<Recado | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const c = estado.tipo === 'pronto' ? estado.c : null;

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(
      () => apiCompras.cotacao(id),
      (r) => setEstado({ tipo: 'pronto', c: r }),
      (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir esta cotação agora.'), sumiu: e instanceof ApiError && e.status === 404 }),
    );
  }, [id, ler]);
  const jaLida = useRef(!!lida);
  useEffect(() => {
    if (!jaLida.current) carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  // A de agora, sem apagar o que está na tela: depois de uma mensagem, e enquanto uma ainda está saindo.
  const reler = useCallback(
    (aoLer?: () => void, aoFalhar?: () => void) =>
      void ler(
        () => apiCompras.cotacao(id),
        (r) => {
          setEstado({ tipo: 'pronto', c: r });
          aoLer?.();
        },
        () => aoFalhar?.(),
      ),
    [id, ler],
  );
  const saindo = !!c?.fornecedores.some((f) => f.envio?.situacao === 'mandando');
  useEffect(() => (saindo ? lerComAbaVisivel(() => reler(), RELER_MS) : undefined), [saindo, reler]);

  const avisar = (r: Recado | null) => {
    setRecado(r);
    irPara(idDoTopo);
  };
  /** A resposta da porta já é a cotação de agora: o que se lia antes não vale mais. */
  function mostrar(nova: CotacaoNaTela) {
    ler.invalidar();
    setEstado({ tipo: 'pronto', c: nova });
    aoMudar();
  }
  function mudouPelaMensagem() {
    setAberto(null);
    setRecado(null);
    aoMudar();
    reler(
      () => irPara(idDoTopo),
      () => avisar({ tom: 'aviso', titulo: 'Não consegui atualizar esta cotação agora.', texto: 'Feche e abra de novo para ver como ela ficou.' }),
    );
  }
  function recusada(motivo: string, nova: CotacaoNaTela) {
    setAberto(null);
    mostrar(nova);
    avisar({ tom: 'aviso', titulo: motivo });
  }
  function pediu(r: PediuCom) {
    setAberto(null);
    mostrar(r.cotacao);
    avisar({ tom: 'ok', titulo: `Pedido nº ${r.pedido.numero} pronto em Estoque › Pedidos.`, texto: `Para mandar, abra o pedido e digite "${r.frase}".`, linhas: r.avisos });
  }

  const aMexer = !!c && !c.fechada && podeMudar;
  const porMandar = manda ? c?.porMandar?.ids : undefined;
  const alvo = aberto && 'quem' in aberto ? (c?.fornecedores.find((f) => f.rascunhoId === aberto.quem) ?? null) : null;
  return (
    <>
      <Gaveta larga titulo={['Cotação', c?.titulo ?? titulo].filter(Boolean).join(': ')} aoFechar={aoFechar} voltarPara={voltarPara}
        rodape={
          <>
            {aMexer && <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ que: 'encerrar' })}>Encerrar a cotação</Button>}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
            {porMandar && <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto({ que: 'mandar', ids: porMandar })}>Mandar</Button>}
          </>
        }>
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Carregando a cotação…</p>
            <SkeletonList rows={4} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="break-words">{estado.msg}</p>
            {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
          </div>
        )}
        {c && (
          <div className="space-y-4" data-cotacao={c.situacao}>
            <div id={idDoTopo} tabIndex={-1} className="space-y-3 outline-none">
              <p className={`break-words text-sm ${texto2}`}>
                {[c.loja.nome, `Aberta ${c.criada.quando}${c.criada.quem ? `, por ${c.criada.quem}` : ''}`, c.fechada ? null : `Vale até ${c.vale}`].filter(Boolean).join(' · ')}
              </p>
              {recado && (
                <Faixa tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto}>
                  {recado.linhas?.map((l) => <span key={l} className="block break-words">{l}</span>)}
                </Faixa>
              )}
              {c.fechada && !recado && <Faixa tom="neutro" titulo={c.fechada} />}
              {c.faixa && <Faixa tom={c.faixa.tom === 'falta' ? 'marca' : 'info'} titulo={c.faixa.titulo} texto={c.faixa.texto} />}
              {c.porMandar && !manda && <Faixa tom="neutro" titulo="Quem manda é o presidente ou o gerente da loja." texto="Se você já falou com o fornecedor, anote o preço que ele disse." />}
            </div>
            <Comparacao c={c} aoAnotar={aMexer ? (f) => setAberto({ que: 'anotar', quem: f.rascunhoId }) : undefined} />
            {c.olhar.length > 0 && (
              <Secao titulo="O que olhar antes">
                <ul className="space-y-2 text-sm">
                  {c.olhar.map((o) => <li key={o.nome} className="break-words border-l-2 border-border pl-3"><b>{o.nome}</b> {o.texto}</li>)}
                </ul>
              </Secao>
            )}
            <Escritas c={c} />
            {aMexer && <PedirA c={c} aoEscolher={(f) => setAberto({ que: 'pedir', quem: f.rascunhoId })} />}
            <Mensagens c={c} manda={manda} marca={podeMudar && !c.fechada} aoMudar={mudouPelaMensagem} />
          </div>
        )}
      </Gaveta>
      {aberto?.que === 'mandar' && (
        <Mandar tipo="cotacao" itens={aberto.ids.map((x) => ({ id: x }))} voltarPara={idDoTopo} aoMandar={mudouPelaMensagem}
          aoFechar={(mexeu) => {
            if (mexeu) mudouPelaMensagem();
            else setAberto(null);
          }} />
      )}
      {c && alvo && aberto?.que === 'anotar' && (
        <AnotarPreco key={alvo.rascunhoId} c={c} f={alvo} voltarPara={idDoTopo} aoFecharACotacao={recusada} aoFechar={() => setAberto(null)}
          aoMudar={(nova) => {
            setRecado(null);
            mostrar(nova);
          }} />
      )}
      {c && alvo?.preco && aberto?.que === 'pedir' && (
        <PedirCom c={c} f={alvo} preco={alvo.preco} voltarPara={idDoTopo} aoFechar={() => setAberto(null)} aoPedir={pediu} aoRecusar={recusada}
          aoAnotar={() => setAberto({ que: 'anotar', quem: alvo.rascunhoId })} />
      )}
      {c && aberto?.que === 'encerrar' && (
        <Encerrar c={c} voltarPara={idDoTopo} aoFechar={() => setAberto(null)} aoRecusar={recusada}
          aoEncerrar={(nova) => {
            setAberto(null);
            mostrar(nova);
            avisar(null);
          }} />
      )}
    </>
  );
}

/** Os fornecedores lado a lado. Quem ainda não tem preço diz por quê, no lugar dele. */
function Comparacao({ c, aoAnotar }: { c: CotacaoNaTela; aoAnotar?: (f: FornecedorNaCotacao) => void }) {
  return (
    <ListaDados
      legenda={`O preço de cada fornecedor para ${c.titulo}`}
      linhas={c.fornecedores}
      chave={(f) => f.rascunhoId}
      nome={(f) => f.fornecedor.nome}
      colunas={[
        { titulo: 'Fornecedor', classe: 'min-w-40', celula: (f) => <NomeComApoio nome={f.fornecedor.nome} apoio={f.relacao} /> },
        {
          titulo: 'Preço',
          classe: 'min-w-28',
          celula: (f) =>
            f.preco ? (
              <>
                <span className="whitespace-nowrap font-mono">{reaisDe(f.preco.precoCentavos)}</span>
                <span className={embaixo}>{f.preco.medida}</span>
              </>
            ) : (
              semPrecoAinda(f)
            ),
        },
        {
          titulo: 'Total com frete',
          classe: 'min-w-32',
          celula: (f) =>
            f.preco ? (
              <>
                <b className="whitespace-nowrap font-mono">{reaisDe(f.preco.totalCentavos)}</b>
                <span className={embaixo}>{f.preco.frete}</span>
                {f.preco.vem && <span className={embaixo}>Vêm {f.preco.vem}</span>}
              </>
            ) : '—',
        },
        {
          titulo: 'Chega',
          classe: 'min-w-32',
          celula: (f) =>
            f.preco ? (
              <>
                {f.preco.chega ?? 'Não disse'}
                {f.preco.atraso && <span className={embaixo}>{f.preco.atraso}</span>}
              </>
            ) : '—',
        },
        { titulo: 'Paga', classe: 'min-w-20', celula: (f) => f.preco?.paga ?? '—' },
      ]}
      acoes={aoAnotar && ((f) => [{
        rotulo: f.preco ? 'Corrigir o preço' : 'Anotar o preço', icone: Pencil, aoClicar: aoAnotar,
        tom: f.preco || f.situacao === 'por_mandar' ? undefined : ('primaria' as const),
      }])}
    />
  );
}

function Escritas({ c }: { c: CotacaoNaTela }) {
  const escreveram = c.fornecedores.filter((f) => f.escreveu.length);
  if (!escreveram.length) return null;
  return (
    <Secao titulo="O que eles escreveram">
      <div className="space-y-2">
        {escreveram.map((f) => <OQueEscreveu key={f.rascunhoId} nome={f.fornecedor.nome} escritas={f.escreveu} />)}
      </div>
      <p className={`break-words text-xs ${texto2}`}>O Regem só guarda. Não responde, não fecha e não muda cadastro.</p>
    </Secao>
  );
}

/** Escolher deixa um pedido pronto: nada sai daqui. */
function PedirA({ c, aoEscolher }: { c: CotacaoNaTela; aoEscolher: (f: FornecedorNaCotacao) => void }) {
  const comPreco = c.fornecedores.filter((f) => f.preco);
  if (!comPreco.length) return null;
  return (
    <Secao titulo="Com quem você pede?">
      <p className="text-sm">Quem escolhe é você. O pedido fica pronto em Estoque › Pedidos, e nada sai agora.</p>
      <span className="flex flex-wrap gap-2">
        {comPreco.map((f) => (
          <Button key={f.rascunhoId} type="button" variant="outline" className={`bg-card ${BOTAO_DO_PE}`} onClick={() => aoEscolher(f)}>Pedir com {f.fornecedor.nome}</Button>
        ))}
      </span>
    </Secao>
  );
}

/** Cada mensagem, com o que ela deu. A que pede a pessoa já vem aberta. */
function Mensagens({ c, manda, marca, aoMudar }: { c: CotacaoNaTela; manda: boolean; marca: boolean; aoMudar: () => void }) {
  const mandadas = c.fornecedores.flatMap((f) => (f.envio ? [{ f, e: f.envio }] : []));
  if (!mandadas.length) return null;
  return (
    <Secao titulo="As mensagens">
      <ul className="space-y-2">
        {mandadas.map(({ f, e }) => (
          <li key={e.id}>
            <details className="rounded-md border border-border bg-card p-3" open={['critico', 'aviso'].includes(TOM_DO_ENVIO[e.situacao])}>
              <summary className="min-h-6 cursor-pointer break-words text-sm">
                <b>{f.fornecedor.nome}</b>: {e.selo}
              </summary>
              <div className="mt-3">
                <OEnvio e={e} manda={manda} marca={marca} semRespostas aoMudar={aoMudar} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </Secao>
  );
}

function Encerrar({ c, voltarPara, aoFechar, aoEncerrar, aoRecusar }: {
  c: CotacaoNaTela;
  voltarPara: string;
  aoFechar: () => void;
  aoEncerrar: (c: CotacaoNaTela) => void;
  aoRecusar: (motivo: string, c: CotacaoNaTela) => void;
}) {
  const [encerrando, setEncerrando] = useState(false);
  const [erro, setErro] = useState('');
  const foi = c.fornecedores.some((f) => f.envio);

  async function encerrar() {
    if (encerrando) return;
    setEncerrando(true);
    setErro('');
    try {
      aoEncerrar(await apiCompras.encerrarCotacao(c.id, c.versao));
    } catch (e) {
      const motivo = handleApiError(e, 'Não consegui encerrar agora.');
      const nova = e instanceof ApiError ? cotacaoDaRecusa(e.details) : null;
      if (nova) return aoRecusar(motivo, nova);
      setEncerrando(false);
      setErro(motivo);
    }
  }
  return (
    <Dialogo alerta titulo="Encerrar a cotação?" aoFechar={aoFechar} fecharNoFundo={false} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={encerrando} onClick={() => void encerrar()}>{encerrando ? 'Encerrando…' : 'Encerrar'}</Button>
        </>
      }>
      <div className="space-y-3 text-sm">
        {erro && <Faixa tom="critico" alerta titulo={erro} texto="A cotação continua aberta." />}
        <p className="break-words">
          <b>{c.titulo}.</b> {foi ? 'Nada mais se anota nela, e nenhum pedido é feito. Quem recebeu a mensagem não é avisado.' : 'O texto não é mandado, e nenhum pedido é feito.'}
        </p>
      </div>
    </Dialogo>
  );
}
