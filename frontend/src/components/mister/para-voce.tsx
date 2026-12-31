'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { api, ApiError, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, SituacoesContadas, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { ConversaDoMister, type AssuntoDaConversa } from '@/components/mister/conversa-do-mister';
import { CartaoDoParaVoce, type AcaoDoCartao } from '@/components/mister/para-voce-cartao';
import { DialogoAgoraNao, DialogoCalar, DialogoResposta, GavetaDeOndeVeio, type OQueCalar, type QuandoVolta } from '@/components/mister/para-voce-dialogos';
import { OQueOMisterFazPorVoce } from '@/components/mister/para-voce-faz';
import { DialogoDoPin } from '@/components/mister/para-voce-pin';
import { QuadroDasAreasDaLoja } from '@/components/mister/quadro-das-areas';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { SITUACOES, cabeNoAviso, instanteEscrito, linkDaConversa, rotaDoItem, semNegrito, type CartaoParaVoce, type ParaVoceLido, type RespostaDoMister, type SituacaoDoCartao } from '@/lib/para-voce';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// MISTER › PARA VOCÊ (AG2; protótipo `mockups/regem-mister-para-voce.html`, aprovado pelo dono em 20/12/2026 com as recomendadas, CP-1
// a CP-9): o que espera uma resposta de quem está logado, o que está andando, o que já foi feito, o que ficou só aqui e o que
// venceu. É a parte em que o Mister abre, para o presidente e para o gerente (que só vê o que o acesso dele permite — quem decide
// é o servidor). Responder aqui e no WhatsApp é a mesma coisa: o mesmo serviço, e vale a primeira resposta.
// Embaixo da lista, o quadro das áreas da loja (PV2a), que lê sozinho depois dela.

type Aberto =
  | { tipo: 'agoraNao' | 'calar' | 'detalhe' | 'pin'; cartao: CartaoParaVoce }
  | { tipo: 'resposta'; cartao: CartaoParaVoce; respostas: RespostaDoMister[] }
  | { tipo: 'conversa'; sobre: AssuntoDaConversa | null }
  | null;

const DE_QUANTO_EM_QUANTO_MS = 60_000;

export function ParaVoce({ presidente, aoContar, aoIrParaPessoas }: { presidente: boolean; aoContar: (n: number) => void; aoIrParaPessoas: () => void }) {
  const [situacao, setSituacao] = useState<SituacaoDoCartao>('espera');
  const [area, setArea] = useState('');
  const [loja, setLoja] = useState('');
  const [busca, setBusca] = useState('');
  // A busca vai ao servidor: espera a pessoa parar de digitar.
  const [buscaFeita, setBuscaFeita] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setBuscaFeita(busca.trim()), 350);
    return () => clearTimeout(t);
  }, [busca]);

  const consulta = new URLSearchParams({ situacao, ...(area ? { area } : {}), ...(loja ? { loja } : {}), ...(buscaFeita ? { busca: buscaFeita } : {}) }).toString();
  const consultaAgora = useRef(consulta);
  consultaAgora.current = consulta;

  // O que foi lido vai guardado com a consulta que o trouxe: a lista de um filtro nunca aparece sob outro (V64).
  const [lido, setLido] = useState<{ consulta: string; dado: ParaVoceLido } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Aberto>(null);
  const [numero, setNumero] = useState<string | null>(null);
  // O quadro das áreas espera a lista responder (bem ou mal), relê depois de cada resposta da pessoa e abre um cartão da lista.
  const [listaRespondeu, setListaRespondeu] = useState(false);
  const [vezDoQuadro, setVezDoQuadro] = useState(0);
  const [cartaoPedido, setCartaoPedido] = useState<string | null>(null);
  const leitura = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const contar = useRef(aoContar);
  contar.current = aoContar;

  const ler = useCallback(async () => {
    const pedida = consultaAgora.current;
    await leitura(
      () => api.get(`/mister/para-voce?${pedida}`) as Promise<ParaVoceLido>,
      (dado) => {
        setLido({ consulta: pedida, dado });
        setErro(null);
        contar.current(dado.contagens.espera);
      },
      (e) => {
        setErro(pedida);
        // Perdeu o acesso (ou o módulo foi desligado): o que estava na tela sai. Falha de passagem guarda a última leitura.
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setLido(null);
      },
      () => setListaRespondeu(true),
    );
  }, [leitura]);

  useEffect(() => {
    void ler();
  }, [consulta, ler]);
  useEffect(() => {
    const parar = lerComAbaVisivel(() => void ler(), DE_QUANTO_EM_QUANTO_MS);
    return () => {
      parar();
      leitura.invalidar();
    };
  }, [ler, leitura]);

  // O número do Mister, para o "Abrir no WhatsApp" da conversa. Sem ele, só a conversa daqui.
  useEffect(() => {
    let vivo = true;
    api
      .get('/mister/whatsapp')
      .then((w: { ligado?: boolean; numeroDoMister?: string | null } | null) => vivo && setNumero(w?.ligado ? (w.numeroDoMister ?? null) : null))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, []);

  const dado = lido?.dado ?? null;
  const daConsulta = lido?.consulta === consulta ? lido.dado : null;
  const semWhatsapp = !!dado && !dado.whatsapp.ligado;
  const conversa = linkDaConversa(numero);

  /** Toda ação: descarta a leitura que estava no caminho, grava, e lê de novo. O foco volta ao título se o botão sumiu. */
  const agir = async <T,>(cartao: CartaoParaVoce, gravar: () => Promise<T>, depois: (r: T) => void) => {
    if (ocupado) return;
    setOcupado(cartao.id);
    leitura.invalidar();
    try {
      depois(await gravar());
    } catch (e) {
      toast.error(handleApiError(e));
    } finally {
      await ler();
      setOcupado(null);
      setVezDoQuadro((n) => n + 1);
      irPara('t-espera', true);
    }
  };

  const mostrar = (cartao: CartaoParaVoce, respostas: RespostaDoMister[]) => {
    if (!respostas.length) {
      setAberto(null);
      toast.success('Feito.');
    } else if (cabeNoAviso(respostas)) {
      setAberto(null);
      toast.info(semNegrito(respostas[0].texto));
    } else setAberto({ tipo: 'resposta', cartao, respostas });
  };

  const tocar = (cartao: CartaoParaVoce, botao: string) =>
    agir(
      cartao,
      () => api.post(rotaDoItem(cartao.id, 'tocar'), { botao }) as Promise<{ respostas: RespostaDoMister[] }>,
      (r) => mostrar(cartao, r.respostas ?? []),
    );

  const naAcao = (cartao: CartaoParaVoce, a: AcaoDoCartao) => {
    if (a.tipo === 'pin' || a.tipo === 'agoraNao' || a.tipo === 'calar' || a.tipo === 'detalhe') return setAberto({ tipo: a.tipo, cartao });
    if (a.tipo === 'conversar') return setAberto({ tipo: 'conversa', sobre: { id: cartao.id, titulo: cartao.titulo } });
    if (a.tipo === 'tocar') return void tocar(cartao, a.botao);
    if (a.tipo === 'ciente') return void agir(cartao, () => api.post(rotaDoItem(cartao.id, 'ciente'), {}), () => toast.success('Certo. Fica em andamento até se resolver.'));
    if (a.tipo === 'deNovo') return void agir(cartao, () => api.post(rotaDoItem(cartao.id, 'de-novo'), {}), () => toast.success('Montei de novo. Confira e responda.'));
    return void agir(cartao, () => api.post(rotaDoItem(cartao.id, 'fez-falta'), { sim: a.sim }) as Promise<{ texto: string }>, (r) => toast.success(r.texto));
  };

  const agoraNao = (cartao: CartaoParaVoce, quando: QuandoVolta) =>
    agir(
      cartao,
      () => api.post(rotaDoItem(cartao.id, 'agora-nao'), { quando }) as Promise<{ volta: string | null }>,
      (r) => {
        setAberto(null);
        toast.success(r.volta ? `Volto a falar disto ${instanteEscrito(r.volta)}.` : 'Certo, não falo mais deste caso. Ele fica em Sem resposta.');
      },
    );

  const calar = (cartao: CartaoParaVoce, oque: OQueCalar) =>
    agir(
      cartao,
      () => api.post(rotaDoItem(cartao.id, 'calar'), { oque }),
      () => {
        setAberto(null);
        toast.success(oque === 'hoje' ? 'Só hoje. Amanhã volta ao normal.' : oque === 'caso' ? 'Não mando mais este caso.' : `Parei com ${cartao.area}. Uma vez por mês eu lembro que está parado.`);
      },
    );

  const [voltando, setVoltando] = useState(false);
  const voltarAReceber = async () => {
    setVoltando(true);
    leitura.invalidar();
    try {
      await api.post('/mister/para-voce/voltar-avisos', {});
      toast.success('Avisos ligados de novo no WhatsApp.');
    } catch (e) {
      toast.error(handleApiError(e));
    } finally {
      await ler();
      setVoltando(false);
    }
  };

  const lojas = dado?.lojas ?? [];
  const filtrando = !!(area || buscaFeita);
  const limpar = () => {
    setArea('');
    setBusca('');
    setBuscaFeita('');
  };

  /** Do quadro para a lista: tira os filtros que esconderiam o cartão e leva a pessoa até ele quando a lista chegar. */
  const abrirCartao = (id: string) => {
    setSituacao('espera');
    limpar();
    setCartaoPedido(id);
  };
  const semFiltro = situacao === 'espera' && !filtrando && !busca;
  useEffect(() => {
    if (!cartaoPedido || !semFiltro || !daConsulta) return;
    setCartaoPedido(null);
    const el = [...document.querySelectorAll<HTMLElement>('[data-cartao]')].find((e) => e.dataset.cartao === cartaoPedido);
    if (!el) {
      toast.info('Este pedido não espera mais por você.');
      document.getElementById('t-espera')?.focus();
      return;
    }
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  }, [cartaoPedido, semFiltro, daConsulta]);
  const faixa = 'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 max-w-3xl flex-1 basis-72 text-sm ${texto2}`}>
          {presidente
            ? 'O que o Mister viu nas suas lojas e depende de uma resposta sua. Nada muda sem o seu "sim".'
            : `O que o Mister viu ${lojas.length === 1 ? `na loja ${lojas[0].nome}` : 'na sua loja'} e depende de uma resposta sua. O que o seu acesso não permite fica com quem pode.`}
        </p>
        <Button type="button" variant="outline" onClick={() => setAberto({ tipo: 'conversa', sobre: null })}>
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Conversar com o Mister
        </Button>
      </div>

      {dado?.whatsapp.pausadoEm && (
        <div className={`${faixa} border-warn/40 bg-warn/10`} role="status">
          <span className="min-w-0 flex-1 basis-64 break-words">
            <b>Você pausou os avisos no WhatsApp em {instanteEscrito(dado.whatsapp.pausadoEm)}.</b> Enquanto isso, tudo aparece só aqui, também os avisos obrigatórios.
          </span>
          <Button type="button" variant="outline" disabled={voltando} onClick={() => void voltarAReceber()}>
            Voltar a receber
          </Button>
        </div>
      )}
      {semWhatsapp && (
        <div className={`${faixa} border-info/40 bg-info/10`} role="status">
          <span className="min-w-0 flex-1 basis-64 break-words">
            <b>Falta ligar o seu WhatsApp ao Mister.</b> Sem ele, você vê tudo, mas não responde por aqui.
          </span>
          <Button type="button" variant="outline" onClick={aoIrParaPessoas}>
            Ligar em Pessoas
          </Button>
        </div>
      )}

      <Card className="space-y-4 p-4 sm:p-5" role="region" aria-labelledby="t-espera">
        <div>
          <h2 id="t-espera" tabIndex={-1} className="font-display text-xl font-bold outline-none">
            O que espera por você {dado && <span className={`font-mono text-base font-semibold ${texto2}`}>({dado.contagens.espera})</span>}
          </h2>
          <p className={`max-w-3xl text-sm ${texto2}`}>O que tem prazo mais curto vem primeiro. Responder aqui ou no WhatsApp dá no mesmo: respondeu num lugar, o outro já sabe.</p>
        </div>

        {dado && (
          <>
            <SituacoesContadas
              todas={{ rotulo: SITUACOES[0].rotulo, n: dado.contagens.espera }}
              opcoes={SITUACOES.slice(1).map((s) => ({ rotulo: s.rotulo, n: dado.contagens[s.v] }))}
              valor={SITUACOES.findIndex((s) => s.v === situacao) - 1}
              aoMudar={(i) => setSituacao(SITUACOES[i + 1].v)}
            />
            <Filtros emLinha>
              <FiltroBusca id="pv-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar por fornecedor, produto, pessoa" />
              <FiltroSelect id="pv-area" rotulo="Área" todos="Todas as áreas" opcoes={area && !dado.areas.includes(area) ? [area, ...dado.areas] : dado.areas} valor={area} aoMudar={setArea} />
              {lojas.length > 1 && <FiltroSelect id="pv-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />}
            </Filtros>
          </>
        )}

        {erro === consulta && !daConsulta ? (
          <div className="rounded-lg border border-border p-6 text-center text-sm" role="alert">
            <p className="font-display text-base font-bold">Não consegui ler agora o que espera por você.</p>
            <p className={`mx-auto mt-1 max-w-xl ${texto2}`}>Isso não quer dizer que não há nada. O que for obrigatório continua saindo no WhatsApp.</p>
            <Button
              type="button"
              variant="outline"
              className="mt-3"
              onClick={() => {
                setErro(null);
                void ler();
              }}
            >
              Tentar de novo
            </Button>
          </div>
        ) : !daConsulta ? (
          <div aria-busy="true" aria-label="Carregando">
            <SkeletonList rows={3} />
          </div>
        ) : (
          <>
            {erro === consulta && (
              <p className="rounded-md bg-warn/10 px-3 py-2 text-sm" role="status">
                Não consegui atualizar agora. O que você vê é de {instanteEscrito(daConsulta.lidoEm)}.
              </p>
            )}
            {daConsulta.itens.length === 0 ? (
              filtrando ? (
                <SemNada titulo="Nada com esse filtro." texto="Tente outra área ou limpe a busca." aoLimpar={limpar} />
              ) : situacao === 'espera' ? (
                <SemNada
                  titulo="Nada espera por você agora."
                  texto={`O Mister leu tudo ${instanteEscrito(daConsulta.lidoEm)}. Quando aparecer algo que precise da sua resposta, ele chama.`}
                />
              ) : (
                <SemNada titulo="Nada aqui por enquanto." texto={TEXTO_DO_VAZIO[situacao]} />
              )
            ) : (
              <ul className="grid gap-3" aria-label={SITUACOES.find((s) => s.v === situacao)!.rotulo}>
                {daConsulta.itens.map((c) => (
                  <CartaoDoParaVoce key={c.id} cartao={c} ocupado={ocupado === c.id} semWhatsapp={semWhatsapp} aoAgir={(a) => naAcao(c, a)} />
                ))}
              </ul>
            )}
            {daConsulta.cortado && <p className={`text-sm ${texto2}`}>Há mais do que cabe aqui: esta lista e as contagens trazem só o mais recente.</p>}
          </>
        )}
      </Card>

      {listaRespondeu && <QuadroDasAreasDaLoja presidente={presidente} loja={loja} variasLojas={lojas.length > 1} vez={vezDoQuadro} aoAbrirCartao={abrirCartao} />}

      {presidente && <OQueOMisterFazPorVoce />}

      {aberto?.tipo === 'agoraNao' && <DialogoAgoraNao cartao={aberto.cartao} ocupado={!!ocupado} aoEscolher={(q) => void agoraNao(aberto.cartao, q)} aoFechar={() => setAberto(null)} />}
      {aberto?.tipo === 'calar' && <DialogoCalar cartao={aberto.cartao} ocupado={!!ocupado} aoEscolher={(o) => void calar(aberto.cartao, o)} aoFechar={() => setAberto(null)} />}
      {aberto?.tipo === 'detalhe' && <GavetaDeOndeVeio cartao={aberto.cartao} aoFechar={() => setAberto(null)} />}
      {aberto?.tipo === 'resposta' && <DialogoResposta respostas={aberto.respostas} ocupado={!!ocupado} aoTocar={(b) => void tocar(aberto.cartao, b)} aoFechar={() => setAberto(null)} />}
      {aberto?.tipo === 'conversa' && (
        <ConversaDoMister
          sobre={aberto.sobre}
          whatsapp={conversa}
          aoFechar={() => {
            setAberto(null);
            void ler();
          }}
          aoMudar={() => void ler()}
          aoIrParaPessoas={aoIrParaPessoas}
        />
      )}
      {aberto?.tipo === 'pin' && <DialogoDoPin cartao={aberto.cartao} aoFechar={() => setAberto(null)} aoMudar={() => void ler()} />}
    </div>
  );
}

function SemNada({ titulo, texto, aoLimpar }: { titulo: string; texto: string; aoLimpar?: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm">
      <p className="font-display text-base font-bold">{titulo}</p>
      <p className={`mx-auto mt-1 max-w-xl ${texto2}`}>{texto}</p>
      {aoLimpar && (
        <Button type="button" variant="outline" className="mt-3" onClick={aoLimpar}>
          Limpar filtros
        </Button>
      )}
    </div>
  );
}

const TEXTO_DO_VAZIO: Record<Exclude<SituacaoDoCartao, 'espera'>, string> = {
  andamento: 'O que você já respondeu e ainda não terminou aparece aqui.',
  feita: 'O que foi feito com a sua resposta aparece aqui.',
  guardado: 'O que o Mister não mandou ao seu WhatsApp aparece aqui, com o motivo.',
  vencida: 'O que passou da hora sem resposta aparece aqui. Nada é feito sem você.',
};
