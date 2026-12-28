'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, getCategoria, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { mandaAoFornecedor, reaisDe } from '@/lib/compras-prontas';
import {
  TOM_DA_FAIXA, TOM_DO_SELO, abertaAinda, botoesDaDiferenca, diferencaDaRecusa, doDocumento, nomeDaAcao, perguntaDeInicio, respostasPorLer,
  type AcaoNaDiferenca, type DiferencaNaGaveta, type DiferencaNaLista, type FaltaDizer, type OQueEleDisse, type Pergunta, type RespostaPronta,
} from '@/lib/diferencas-da-entrega';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { Selo, dataBr, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { CampoDeFoto, FotoGuardada } from '@/components/compras/campo-de-foto';
import { ehDoPin } from '@/components/compras/dialogo-com-pin';
import { OEnvio, OQueEscreveu } from '@/components/compras/envio/envio';
import { Mandar } from '@/components/compras/envio/mandar';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { DialogoDaResposta, DialogoDeAbater, DialogoDeDesfazer, DialogoDoAcerto } from './dialogos';
import { PerguntaFechada, ResponderAPergunta } from './perguntas';

// A GAVETA DE UMA DIFERENÇA (protótipo `mockups/regem-compras-e-fornecedores.html`, "Chegou diferente" › Abrir; CF-10 e CF-11): o pedido, a nota e
// o que chegou lado a lado, o que falta uma pessoa dizer, a prova, o que o fornecedor escreveu e a conta a pagar dele. A equipe confere e junta a
// prova; cobrar, ler a resposta e mexer na conta é do presidente, e a porta confere de novo. Cada passo leva a versão que está na tela: se
// alguém mexeu no meio, a porta recusa e devolve como está agora.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; d: DiferencaNaGaveta };
type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
/** Os que abrem um diálogo por cima da gaveta. */
type Aberto = Extract<AcaoNaDiferenca, 'mandar' | 'ler_a_mensagem' | 'ler_a_resposta' | 'acertar' | 'abater' | 'desfazer'>;
const RELER_MS = 5_000;
const LIDO_COMO: Readonly<Record<OQueEleDisse, string>> = { desconto: 'Lido como desconto na conta a pagar.', proxima: 'Lido como acerto na próxima entrega.' };
const naoAbriu = (e: unknown): Estado => ({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir esta diferença agora.'), sumiu: e instanceof ApiError && e.status === 404 });

export function GavetaDaDiferenca({ id, itens, fornecedores, voltarPara, aoTrocar, aoFechar, aoMudar }: {
  id: string;
  /** As da lista: as outras da mesma entrega aparecem no fim. */
  itens: readonly DiferencaNaLista[];
  /** O cadastro, para "De quem veio?". Vazio para quem não o vê. */
  fornecedores: readonly { id: string; nome: string }[];
  voltarPara: string;
  aoTrocar: (id: string) => void;
  aoFechar: () => void;
  /** Algo mudou no servidor: a lista relê. */
  aoMudar: () => void;
}) {
  const base = useId();
  const idDoTopo = `${base}-topo`;
  const idDoRecado = `${base}-recado`;
  const idDaPergunta = `${base}-pergunta`;

  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [recado, setRecado] = useState<Recado | null>(null);
  const [fazendo, setFazendo] = useState<AcaoNaDiferenca | ''>('');
  const [aberto, setAberto] = useState<Aberto | null>(null);
  /** A pergunta que a pessoa abriu para mudar. Nulo: aparece a que falta. */
  const [mudando, setMudando] = useState<FaltaDizer | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const d = estado.tipo === 'pronto' ? estado.d : null;
  const irPara = useLevarOFoco();
  const presidente = getCategoria() === 'presidente';

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(() => apiCompras.diferenca(id), (r) => setEstado({ tipo: 'pronto', d: r }), (e) => setEstado(naoAbriu(e)));
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  // Como está agora, sem apagar o que a pessoa lê: depois de uma recusa, e enquanto a mensagem ainda está saindo.
  const reler = useCallback(
    (aoFalhar?: () => void) =>
      void ler(
        () => apiCompras.diferenca(id),
        (r) => setEstado({ tipo: 'pronto', d: r }),
        (e) => (e instanceof ApiError && e.status === 404 ? setEstado(naoAbriu(e)) : aoFalhar?.()),
      ),
    [id, ler],
  );
  const saindo = d?.envio?.situacao === 'mandando';
  useEffect(() => (saindo ? lerComAbaVisivel(() => reler(), RELER_MS) : undefined), [saindo, reler]);

  const avisar = (r: Recado) => {
    setRecado(r);
    irPara(idDoRecado);
  };
  function mostrar(r: DiferencaNaGaveta) {
    ler.invalidar();
    setEstado({ tipo: 'pronto', d: r });
    setAberto(null);
    setMudando(null);
    aoMudar();
  }
  /** A gaveta ficou para trás: fecha o diálogo, diz o porquê e lê como está agora. */
  function ficouParaTras(r: Recado) {
    setAberto(null);
    aoMudar();
    reler();
    avisar(r);
  }
  /** A mensagem mexeu com a diferença: ela aparece como ficou, e a lista também. */
  function mudouPelaMensagem() {
    aoMudar();
    reler(() => avisar({ tom: 'aviso', titulo: 'Não consegui atualizar esta diferença agora.', texto: 'Feche e abra de novo para ver como ela ficou.' }));
  }
  /** Um passo que grava. Lança só a recusa que a pessoa resolve onde está: o PIN, um campo, a rede que caiu antes de sair. */
  async function dar(chamar: () => Promise<DiferencaNaGaveta>, feito: (r: DiferencaNaGaveta) => string): Promise<void> {
    try {
      const r = await chamar();
      mostrar(r);
      setRecado(null);
      toast.success(feito(r));
      irPara(idDoTopo);
    } catch (e) {
      if (ehDoPin(e)) throw e;
      const recusa = e instanceof ApiError ? e : null;
      const agora = diferencaDaRecusa(recusa?.details);
      if (agora) {
        mostrar(agora);
        return avisar({ tom: 'aviso', titulo: handleApiError(e, 'Esta diferença mudou. Veja como ela está agora.') });
      }
      if (semResposta(e)) return ficouParaTras({ tom: 'critico', titulo: 'A resposta não chegou.', texto: 'Confira como ficou antes de tentar de novo.' });
      if (recusa && (recusa.status === 404 || recusa.status === 409)) return ficouParaTras({ tom: 'aviso', titulo: handleApiError(e, 'Esta diferença mudou. Veja como ela está agora.') });
      throw e;
    }
  }
  /** O passo de um toque, sem diálogo: a recusa aparece na própria gaveta. */
  async function noToque(qual: AcaoNaDiferenca, chamar: () => Promise<DiferencaNaGaveta>, feito: string) {
    if (fazendo) return;
    setFazendo(qual);
    setRecado(null);
    try {
      await dar(chamar, () => feito);
    } catch (e) {
      avisar({ tom: 'critico', titulo: handleApiError(e, 'Não deu certo agora.') });
    } finally {
      setFazendo('');
    }
  }
  const responder = (corpo: RespostaPronta) => void noToque('conferir', () => apiCompras.conferirDiferenca(id, corpo), 'Anotado.');
  const porAFoto = (foto: string) => d && void noToque('foto', () => apiCompras.porFotoNaDiferenca(id, d.versao, foto), 'Foto guardada.');
  function tocar(a: AcaoNaDiferenca) {
    if (!d || fazendo) return;
    setRecado(null);
    if (a === 'falar') return void noToque(a, () => apiCompras.faloComEle(id, d.versao), 'Combinado. Pergunto na próxima entrega se o crédito veio.');
    if (a === 'reabrir') return void noToque(a, () => apiCompras.reabrirDiferenca(id, d.versao), 'Aberta de novo.');
    if (a !== 'conferir' && a !== 'foto') setAberto(a);
  }
  const abrirPergunta = (qual: FaltaDizer) => {
    setRecado(null);
    setMudando(qual);
    irPara(idDaPergunta);
  };
  const largarPergunta = () => {
    setMudando(null);
    irPara(idDoTopo);
  };

  const pode = (a: AcaoNaDiferenca) => !!d?.acoes.includes(a);
  const botoes = d ? botoesDaDiferenca(d) : null;
  const doPe = (a: AcaoNaDiferenca, principal: boolean) => (
    <Button key={a} type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={!!fazendo} onClick={() => tocar(a)}>
      {fazendo === a ? 'Um instante…' : d && nomeDaAcao(a, d)}
    </Button>
  );
  const rodape = (
    <>
      {!botoes?.principal && <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>}
      {botoes?.aoLado && doPe(botoes.aoLado, false)}
      {botoes?.principal && doPe(botoes.principal, true)}
    </>
  );

  return (
    <>
      <Gaveta titulo={d?.titulo ?? 'Diferença'} aoFechar={aoFechar} voltarPara={voltarPara} rodape={rodape}>
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Carregando a diferença…</p>
            <SkeletonList rows={4} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="break-words">{estado.msg}</p>
            {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
          </div>
        )}
        {d && botoes && (
          <div className="space-y-4" data-diferenca={d.situacao}>
            <p className={`break-words text-sm ${texto2}`}>{[d.fornecedor ?? 'Sem fornecedor', d.produto].join(' · ')}</p>
            {recado && <Faixa id={idDoRecado} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
            <Faixa id={idDoTopo} tom={TOM_DA_FAIXA[d.topo.tom]} titulo={d.topo.titulo} texto={d.topo.texto} />
            <Perguntas d={d} qual={mudando ?? perguntaDeInicio(d.perguntas)} pode={pode('conferir')} mudando={mudando !== null} fornecedores={fornecedores} idDaPergunta={idDaPergunta}
              ocupado={!!fazendo} guardando={fazendo === 'conferir'} aoAbrir={abrirPergunta} aoLargar={largarPergunta} aoResponder={responder} />
            <OQueChegou d={d} />
            <Secao titulo="A prova">
              {pode('foto') ? (
                <CampoDeFoto nome="foto" endereco={d.foto} ocupado={!!fazendo} aoChegar={porAFoto} dica="A foto vai junto na cobrança." semFoto="A cobrança pode ir sem ela." />
              ) : (
                d.foto && <FotoGuardada nome="foto" endereco={d.foto} />
              )}
              <Pares>
                <Par rotulo="Nota">{d.nota ? `Número ${d.nota}` : 'Sem número'}</Par>
                <Par rotulo="Conferiu">{d.conferiu}</Par>
              </Pares>
            </Secao>
            <OQueEleRespondeu d={d} />
            <NaConta d={d} />
            {d.envio && (
              <Secao titulo="A última mensagem">
                <OEnvio e={d.envio} manda={mandaAoFornecedor(getCategoria())} marca={false} semRespostas aoMudar={mudouPelaMensagem} />
              </Secao>
            )}
            {botoes.outras.length > 0 && (
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">{botoes.outras.map((a) => doPe(a, false))}</div>
            )}
            <DaMesmaEntrega outras={doDocumento(itens, d.documento.tipo, d.documento.id).filter((x) => x.id !== d.id)} aoAbrir={aoTrocar} />
            {!presidente && abertaAinda(d) && (
              <p className={`break-words border-t border-border pt-4 text-xs ${texto2}`}>Você confere e junta a prova. Quem manda a cobrança e diz que acertou é o presidente.</p>
            )}
          </div>
        )}
      </Gaveta>
      {d && (aberto === 'mandar' || aberto === 'ler_a_mensagem') && d.rascunho && (
        <Mandar tipo="cobranca" itens={[{ id: d.rascunho.id }]} voltarPara={idDoTopo}
          aoMandar={() => { setAberto(null); irPara(idDoTopo); mudouPelaMensagem(); }}
          aoFechar={(mexeu) => {
            setAberto(null);
            if (mexeu) mudouPelaMensagem();
          }} />
      )}
      {d && aberto === 'ler_a_resposta' && (
        <DialogoDaResposta d={d} voltarPara={idDoTopo} aoFechar={() => setAberto(null)}
          aoGuardar={(corpo) => dar(() => apiCompras.dizerOQueVale(id, corpo), () => (corpo.diz === 'proxima' ? 'Combinado. Pergunto na próxima entrega se o crédito veio.' : 'Anotado. Falta abater na conta.'))} />
      )}
      {d && aberto === 'acertar' && (
        <DialogoDoAcerto d={d} voltarPara={idDoTopo} aoFechar={() => setAberto(null)}
          aoGuardar={(corpo) => dar(() => apiCompras.acertarDiferenca(id, corpo.versao, typeof corpo.texto === 'string' ? corpo.texto : ''), () => 'Anotado como acertada.')} />
      )}
      {d && aberto === 'abater' && (
        <DialogoDeAbater d={d} voltarPara={idDoTopo} aoFechar={() => setAberto(null)}
          aoGuardar={(corpo, conta) => dar(() => apiCompras.abaterNaConta(id, corpo), () => `Abatido. A conta ficou em ${reaisDe(conta.ficaCentavos)}.`)} />
      )}
      {d && aberto === 'desfazer' && (
        <DialogoDeDesfazer d={d} voltarPara={idDoTopo} aoFechar={() => setAberto(null)}
          aoGuardar={(pin) => dar(() => apiCompras.desfazerAbate(id, d.versao, pin), () => 'Desfeito. A conta voltou ao valor de antes.')} />
      )}
    </>
  );
}

/** O que só a pessoa sabe dizer: a que falta aberta, e as outras em uma linha cada. */
function Perguntas({ d, qual, pode, mudando, fornecedores, idDaPergunta, ocupado, guardando, aoAbrir, aoLargar, aoResponder }: {
  d: DiferencaNaGaveta;
  qual: FaltaDizer | null;
  pode: boolean;
  mudando: boolean;
  fornecedores: readonly { id: string; nome: string }[];
  idDaPergunta: string;
  ocupado: boolean;
  guardando: boolean;
  aoAbrir: (qual: FaltaDizer) => void;
  aoLargar: () => void;
  aoResponder: (corpo: RespostaPronta) => void;
}) {
  // A faixa de cima já diz a que falta. Para quem não responde aqui, não há o que repetir.
  const naFaixa = (p: Pergunta) => p.situacao === 'falta' && d.topo.titulo === p.titulo;
  const daTela = d.perguntas.filter((p) => (pode && p.responde) || !naFaixa(p));
  if (!daTela.length) return null;
  return (
    <div className="space-y-3">
      {daTela.map((p) =>
        pode && p.responde && p.falta === qual ? (
          <div key={p.falta} id={idDaPergunta} tabIndex={-1} role="group" aria-label={p.titulo} className="space-y-3 rounded-md border border-border bg-card p-3 outline-none">
            {!naFaixa(p) && (
              <p className="break-words text-sm">
                <b className="block">{p.titulo}</b>
                <span className={`block ${texto2}`}>{p.texto}</span>
                {p.dita && <span className="mt-1 block">Dito antes: {p.dita}.</span>}
              </p>
            )}
            <ResponderAPergunta p={p} medidas={d.medidas} fornecedores={fornecedores} versao={d.versao} ocupado={ocupado} guardando={guardando} aoResponder={aoResponder}
              aoCancelar={mudando ? aoLargar : undefined} />
          </div>
        ) : (
          <PerguntaFechada key={p.falta} p={p} podeResponder={pode} ocupado={ocupado} aoAbrir={() => aoAbrir(p.falta)} />
        ),
      )}
    </div>
  );
}

/** O pedido, a nota e o que chegou, e o que essa diferença vale. */
function OQueChegou({ d }: { d: DiferencaNaGaveta }) {
  const colunas = [['Pedido', d.colunas.pedido], ['Nota', d.colunas.nota], ['Chegou', d.colunas.chegou]] as const;
  return (
    <Secao titulo="A diferença">
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1.6fr]">
        {colunas.map(([rotulo, valor]) => (
          <div key={rotulo} className="min-w-0 rounded-md border border-border bg-card p-3 text-sm">
            <dt className={`text-xs font-bold ${texto2}`}>{rotulo}</dt>
            <dd className="break-words font-semibold">{valor}</dd>
          </div>
        ))}
      </dl>
      <Pares>
        <Par rotulo="Entrega">{dataBr(d.dia)} · {d.loja.nome}</Par>
        {d.quantidade && <Par rotulo="Quantidade">{d.quantidade}</Par>}
        {d.valorCentavos !== null && <Par rotulo="Valor"><b className="whitespace-nowrap">{reaisDe(d.valorCentavos)}</b></Par>}
      </Pares>
      {d.mudou && <Faixa tom="aviso" titulo="O recebimento mudou depois" texto={d.mudou} />}
    </Secao>
  );
}

/** O que ele escreveu, como a pessoa leu, e o que chegou e ninguém leu ainda. */
function OQueEleRespondeu({ d }: { d: DiferencaNaGaveta }) {
  const porLer = respostasPorLer(d);
  if (!d.escreveu && !porLer.length) return null;
  return (
    <Secao titulo="O que ele escreveu">
      {d.escreveu && (
        <>
          <OQueEscreveu escritas={[{ quando: d.escreveu.quando, texto: d.escreveu.texto, quem: null, alertas: d.escreveu.alertas }]} />
          <p className={`break-words text-xs ${texto2}`}>{LIDO_COMO[d.escreveu.diz]}{d.escreveu.vale ? '' : ' O valor mudou depois. Confirme de novo com ele.'}</p>
        </>
      )}
      <OQueEscreveu escritas={porLer} />
    </Secao>
  );
}

/** As contas a pagar dele, com o crédito, e por que uma delas não serve. */
function NaConta({ d }: { d: DiferencaNaGaveta }) {
  if (!d.contas || (!d.contas.aviso && !d.contas.itens.length)) return null;
  return (
    <Secao titulo="Na conta a pagar">
      {d.contas.aviso && <p className="break-words text-sm">{d.contas.aviso}</p>}
      {d.contas.itens.length > 0 && (
        <ul className="space-y-2">
          {d.contas.itens.map((c) => (
            <li key={c.id} className="break-words rounded-md border border-border bg-card p-3 text-sm">
              <b className="block">{c.nome}</b>
              <span className={`block text-xs ${texto2}`}>{[c.desta ? 'Desta entrega' : '', c.vence ?? ''].filter(Boolean).join(' · ')}</span>
              <span className="block">Hoje, <span className="whitespace-nowrap">{reaisDe(c.hojeCentavos)}</span>{c.porQueNao === null && <>. Com o crédito, <b className="whitespace-nowrap">{reaisDe(c.ficaCentavos)}</b></>}</span>
              {c.porQueNao && <span className="block">{c.porQueNao}</span>}
            </li>
          ))}
        </ul>
      )}
    </Secao>
  );
}

function DaMesmaEntrega({ outras, aoAbrir }: { outras: readonly DiferencaNaLista[]; aoAbrir: (id: string) => void }) {
  if (!outras.length) return null;
  return (
    <Secao titulo="Desta mesma entrega">
      <ul className="space-y-2">
        {outras.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm">
            <span className="min-w-0 flex-1 basis-56 break-words">
              <b className="block">{o.titulo}</b>
              <span className={`block text-xs ${texto2}`}>{o.produto}</span>
              <span className="mt-1 block"><Selo tom={TOM_DO_SELO[o.tom]} quebrar>{o.selo}</Selo></span>
            </span>
            <Button type="button" variant="outline" size="sm" aria-label={`Abrir: ${o.titulo}, ${o.produto}`} onClick={() => aoAbrir(o.id)}>Abrir</Button>
          </li>
        ))}
      </ul>
    </Secao>
  );
}
