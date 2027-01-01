'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { ofertaDosDois, ofertaParaChamar, ONDE, PEDE_RELER, type AcaoDoPedido, type Oferta, type OsDois, type PedidoPronto, type QuemLeva } from '@/lib/entregador-de-fora';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { toast } from '@/lib/toast';
import { useAberto } from '@/components/cozinha/ganchos';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { useRelerComOFoco } from '@/components/preparo/pecas';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Chamar, Esperar, PedirAoPresidente } from './dialogos';
import { GavetaDoPedido } from './gaveta-do-pedido';
import { ID_DOS_PEDIDOS, OsPedidosProntos } from './lista-dos-pedidos';
import { Ir, Lendo, NaoLeu } from './pecas';
import { NenhumServico, OGastoDeHoje, OQuePedeVoce, OsDaCasa } from './quadros';

// DELIVERY › PAINEL › QUEM LEVA? (protótipo `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13; mig 656, só nuvem, desligado de fábrica):
// quem da casa chega a tempo em cada pedido pronto e, para o que ninguém chega, o preço do serviço de entrega e o chamado com o PIN do
// presidente. Os preços são pedidos só com esta tela aberta, e só para os pedidos que precisam.

const RELER_A_CADA = 60_000;
const NAO_LI = 'Não consegui ler os pedidos prontos agora. O despacho no Painel continua normal.';
const SEM_PRECO = 'Não consegui pedir os preços agora. O despacho com os da casa continua normal.';

/** A lista e os preços. Só vale a resposta mais nova pela hora do servidor: um preço que demorou não traz de volta a lista de antes (V64). */
function useQuemLeva() {
  const aberta = useAberto();
  const [r, setR] = useState<QuemLeva | null>(null);
  const [erro, setErro] = useState('');
  const [semPreco, setSemPreco] = useState('');
  const pedindo = useRef(false);

  const receber = useCallback(
    (nova: QuemLeva) => {
      if (!aberta.current) return;
      setErro('');
      setR((antes) => (antes && antes.agora > nova.agora ? antes : nova));
    },
    [aberta],
  );
  const pedirPrecos = useCallback(async () => {
    if (pedindo.current) return;
    pedindo.current = true;
    try {
      receber((await apiDeFora.precos()).lista);
      if (aberta.current) setSemPreco('');
    } catch {
      if (aberta.current) setSemPreco(SEM_PRECO);
    } finally {
      pedindo.current = false;
    }
  }, [aberta, receber]);
  /** A lista na hora, e depois os preços que faltam, quando alguma loja tem de quem pedir. */
  const reler = useCallback(async () => {
    try {
      const nova = await apiDeFora.lista();
      receber(nova);
      if (aberta.current && nova.lojas.some((l) => l.servico.ligado)) await pedirPrecos();
    } catch (e) {
      if (aberta.current) setErro(handleApiError(e, NAO_LI));
    }
  }, [aberta, receber, pedirPrecos]);

  useEffect(() => {
    void reler();
    return lerComAbaVisivel(() => void reler(), RELER_A_CADA);
  }, [reler]);
  return { r, erro, semPreco, reler, receber };
}

/** O diálogo aberto guarda o pedido e a oferta que a pessoa viu: a releitura por baixo não troca o valor que ela está aprovando. */
type Aberto = { acao: 'chamar' | 'pedir'; p: PedidoPronto; oferta: Oferta; dois: OsDois | null } | { acao: 'esperar'; p: PedidoPronto } | null;

export function QuemLevaDeFora() {
  const { r, erro, semPreco, reler, receber } = useQuemLeva();
  if (!r) return erro ? <NaoLeu msg={erro} tentar={() => void reler()} /> : <Lendo oQue="Vendo quem pode levar os pedidos prontos" linhas={6} />;
  return (
    <div className="space-y-4">
      {(erro || semPreco) && (
        <Card className="p-4">
          <Falhou msg={erro ? `${erro} A lista abaixo é a da leitura de antes.` : semPreco} tentar={() => void reler()} />
        </Card>
      )}
      <Vista r={r} aoReler={() => void reler()} aoReceber={receber} />
    </div>
  );
}

function Vista({ r, aoReler, aoReceber }: { r: QuemLeva; aoReler: () => void; aoReceber: (r: QuemLeva) => void }) {
  const [gaveta, setGaveta] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Aberto>(null);
  const [ocupada, setOcupada] = useState(false);
  const reler = useRelerComOFoco(r, ID_DOS_PEDIDOS, aoReler);
  // Quem veio do Painel ou de uma corrida que voltou já cai no pedido dela.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('pedido');
    if (!id) return;
    setGaveta(id);
    window.history.replaceState(window.history.state, '', ONDE.quemLeva);
  }, []);

  /** O preço de um pedido só, e o recado que se fecha: sem diálogo, porque não chamam ninguém. */
  const direto = async (acao: 'preco' | 'agora_nao', p: PedidoPronto, dois: OsDois | null) => {
    if (ocupada) return;
    setOcupada(true);
    try {
      if (acao === 'preco') {
        const { lista } = await apiDeFora.precos(p.id);
        aoReceber(lista);
        const agora = lista.pedidos.find((x) => x.id === p.id);
        if (agora && !agora.ofertas.length) toast.info(agora.semPreco?.motivo ?? 'Nenhum serviço deu o preço agora.', 9000);
      } else {
        await apiDeFora.fecharRecado(p.id);
        toast.success(p.recado?.tipo === 'esperar' ? 'Volto a propor um de fora neste pedido.' : `Certo. ${dois ? 'Os dois pedidos seguem' : 'O pedido segue'} com os da casa.`);
        reler();
      }
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui agora. Tente de novo.'), 9000);
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) aoReler();
    } finally {
      setOcupada(false);
    }
  };
  const agir = (acao: AcaoDoPedido, p: PedidoPronto, dois: OsDois | null = null) => {
    if (acao === 'abrir') return setGaveta(p.id);
    if (acao === 'preco' || acao === 'agora_nao') return void direto(acao, p, dois);
    if (acao === 'esperar') return p.daCasa ? setAberto({ acao, p }) : setGaveta(p.id);
    const oferta = dois ? ofertaDosDois(dois) : ofertaParaChamar(p);
    if (oferta) setAberto({ acao, p, oferta, dois });
  };
  const fechar = () => setAberto(null);
  const doDialogo = { r, aoMudar: reler, aoFechar: fechar };

  return (
    <>
      <OQuePedeVoce r={r} aoAgir={(acao, { pedido, dois }) => agir(acao, pedido, dois)} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <OsDaCasa r={r} />
        <div className="grid grid-cols-1 gap-4">
          {r.lojas.some((l) => l.servico.ligado) && <OGastoDeHoje r={r} />}
          <NenhumServico r={r} aoMudar={aoReler} />
        </div>
      </div>
      {r.pedidos.length ? (
        <OsPedidosProntos r={r} aoAbrir={setGaveta} />
      ) : (
        <EmptyState
          title="Nenhum pedido pronto esperando"
          description="Quando um pedido de entrega ficar pronto, ele aparece aqui com quem pode levar e a que horas chega."
          action={<Ir para="/delivery">Ir para o Painel</Ir>}
        />
      )}
      {gaveta && (
        <GavetaDoPedido
          key={gaveta}
          id={gaveta}
          p={r.pedidos.find((p) => p.id === gaveta) ?? null}
          r={r}
          ocupada={ocupada}
          aoAgir={agir}
          aoMudar={aoReler}
          aoFechar={() => setGaveta(null)}
          voltarPara={ID_DOS_PEDIDOS}
        />
      )}
      {aberto?.acao === 'chamar' && aberto.oferta.centavos != null && <Chamar {...doDialogo} p={aberto.p} dois={aberto.dois} oferta={{ ...aberto.oferta, centavos: aberto.oferta.centavos }} />}
      {aberto?.acao === 'pedir' && <PedirAoPresidente {...doDialogo} p={aberto.p} dois={aberto.dois} oferta={aberto.oferta} />}
      {aberto?.acao === 'esperar' && aberto.p.daCasa && <Esperar {...doDialogo} p={aberto.p} quem={aberto.p.daCasa} />}
    </>
  );
}
