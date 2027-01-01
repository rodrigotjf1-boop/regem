'use client';

import { useId, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { emReais } from '@/lib/conciliacao';
import {
  comoPaga, diferenca, horaDe, lojaDe, melhorOferta, oPedido, ofertaParaChamar, ofertaQueExplica, ONDE, ondeVai, osDoisDe, quemPodeLevar, topoDoPedido, type AcaoDoPedido, type Oferta, type OsDois,
  type PedidoPronto, type QuemLeva,
} from '@/lib/entregador-de-fora';
import { toast } from '@/lib/toast';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Dica, Linha, Linhas, Numero } from '@/components/preparo/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { FaixaDoTopo, Ir } from './pecas';

// A GAVETA DE UM PEDIDO PRONTO: quem pode levar e a que horas, o que o cliente ainda paga, quem paga a corrida e o que o serviço recebe. A
// situação e as ofertas são do servidor; cada botão abre o diálogo da tela.

type DaGaveta = {
  id: string;
  p: PedidoPronto | null;
  r: QuemLeva;
  /** Uma ação direta (o preço, o recado) está indo. */
  ocupada: boolean;
  aoAgir: (acao: AcaoDoPedido, p: PedidoPronto, dois?: OsDois | null) => void;
  aoMudar: () => void;
  aoFechar: () => void;
  voltarPara: string;
};

export function GavetaDoPedido({ id, p, r, ocupada, aoAgir, aoMudar, aoFechar, voltarPara }: DaGaveta) {
  if (!p)
    return (
      <Gaveta titulo="Pedido" aoFechar={aoFechar} voltarPara={voltarPara}>
        <Faixa tom="info" titulo="Este pedido não espera mais entregador" aoVivo>
          Ele já saiu, foi cancelado, ou a hora dele passou. Feche para ver os que esperam.
        </Faixa>
      </Gaveta>
    );
  const loja = lojaDe(p, r);
  const oferta = ofertaParaChamar(p);
  const dois = osDoisDe(p, r);
  const espera = p.recado?.tipo === 'esperar';
  const pediu = p.recado?.tipo === 'pedir' ? p.recado : null;
  const livre = p.situacao !== 'chamada' && p.situacao !== 'casa';
  const podePerguntar = loja.servico.ligado && !p.faltaDado.length && ((p.situacao === 'nao_sei' && p.falta === 'volta') || p.situacao === 'sem_preco');
  const botao = (rotulo: string, acao: AcaoDoPedido, principal = false, par: OsDois | null = null) => (
    <Button key={rotulo} type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={ocupada} onClick={() => aoAgir(acao, p, par)}>
      {rotulo}
    </Button>
  );
  const por = (rotulo: string, centavos: number | null) => (centavos == null ? rotulo : `${rotulo} por ${emReais(centavos)}`);
  const pe = [
    p.situacao === 'chamada' && (
      <Ir key="corrida" para={ONDE.corridas} noPe>
        Ver a corrida
      </Ir>
    ),
    pediu && r.podeChamar && botao('Agora não', 'agora_nao'),
    podePerguntar && !oferta && botao(p.semPreco ? 'Pedir o preço de novo' : 'Pedir o preço', 'preco'),
    p.situacao === 'teto' && r.podeChamar && (
      <Ir key="teto" para={ONDE.ajustes} noPe>
        Mudar o teto
      </Ir>
    ),
    livre && p.daCasa && botao(`Esperar ${p.daCasa.nome.trim().split(/\s+/)[0]}`, 'esperar', !oferta),
    espera && botao('Voltar a propor', 'agora_nao'),
    oferta && (r.podeChamar ? botao(por(dois ? 'Só este' : 'Chamar', oferta.centavos), 'chamar', !dois) : !pediu && botao(dois ? 'Pedir só este' : 'Pedir ao presidente', 'pedir', !dois)),
    dois && (r.podeChamar ? botao(por('Chamar os dois', dois.j.centavos), 'chamar', true, dois) : !dois.ps.some((x) => x.recado) && botao('Pedir os dois ao presidente', 'pedir', true, dois)),
  ].filter(Boolean);

  return (
    <Gaveta titulo={oPedido(p)} aoFechar={aoFechar} voltarPara={voltarPara} rodape={pe.length ? <>{pe}</> : undefined}>
      <div className="space-y-4 text-sm">
        <p className={`break-words ${texto2}`}>{ondeVai(p, r.lojas)}</p>
        <FaixaDoTopo topo={topoDoPedido(p, r)} />
        {pediu && (
          <Faixa tom="info">
            {pediu.quem ?? 'A gerência'} pediu um de fora ao presidente às {horaDe(pediu.em, loja.fuso)}.
          </Faixa>
        )}
        {p.ultimaCorrida && (
          <p className="break-words">
            {p.ultimaCorrida.situacao === 'ninguem' ? 'Ninguém aceitou a última corrida.' : p.ultimaCorrida.situacao === 'voltou' ? 'O pedido voltou da última corrida.' : 'A última corrida não saiu.'}
            {p.ultimaCorrida.motivo && ` ${p.ultimaCorrida.motivo}`}
          </p>
        )}
        <QuemPodeLevar p={p} r={r} />
        {p.receber && !p.deFora && <FaltaReceber p={p} oferece={r.ajustes.oferecerPix && p.situacao !== 'chamada' && !p.leva && !p.daCasa?.ok} aoMudar={aoMudar} />}
        {p.faltaDado.includes('o CEP') && livre && <OCep key={id} p={p} aoMudar={aoMudar} />}
        {p.ofertas.length > 0 && (dois ? <QuemPagaOsDois dois={dois} /> : <QuemPaga p={p} oferta={oferta ?? melhorOferta(p) ?? ofertaQueExplica(p)} />)}
        {livre && loja.servico.ligado && !p.receber && (
          <Secao titulo="O que o serviço recebe">
            <ul className="list-disc space-y-1 pl-5">
              <li>O endereço da entrega.</li>
              <li>O primeiro nome e o telefone do cliente.</li>
            </ul>
            <Dica>Os itens e o valor do pedido não vão.</Dica>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}

function QuemPodeLevar({ p, r }: { p: PedidoPronto; r: QuemLeva }) {
  const podem = quemPodeLevar(p, r);
  if (!podem.length) return null;
  return (
    <Secao titulo="Quem pode levar">
      <Linhas>
        {podem.map((x) => (
          <Linha key={x.chave} titulo={x.nome} texto={x.texto}>
            <span className="flex flex-wrap items-center gap-2">
              {x.centavos != null && (
                <span>
                  <Numero forte>{emReais(x.centavos)}</Numero>
                  {x.pelosDois && ' pelos dois'}
                </span>
              )}
              {x.selo && <Selo tom={x.selo.tom}>{x.selo.nome}</Selo>}
            </span>
          </Linha>
        ))}
      </Linhas>
    </Secao>
  );
}

/** O pedido a receber na porta só vai com os da casa (EF-5). Quem já pagar no Pix pode ir com o de fora. */
function FaltaReceber({ p, oferece, aoMudar }: { p: PedidoPronto; oferece: boolean; aoMudar: () => void }) {
  const [indo, setIndo] = useState(false);
  const [feito, setFeito] = useState('');
  const [erro, setErro] = useState('');
  const oferecer = async () => {
    setIndo(true);
    setErro('');
    try {
      const o = await apiDeFora.oferecerPix(p.id);
      if (o.saiu) toast.success('Ofereci o Pix ao cliente pelo WhatsApp da loja.');
      if (o.saiu || o.jaFoi) setFeito(o.saiu ? 'O cliente recebeu a oferta. Quando o Pix entrar, o pedido pode ir com o de fora.' : 'A oferta já foi mandada. Quando o Pix entrar, o pedido pode ir com o de fora.');
      else setErro(`O cliente não recebeu a oferta${o.motivo ? `: ${o.motivo}` : ''}.`);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui oferecer o Pix agora. Tente de novo.'));
      aoMudar();
    } finally {
      setIndo(false);
    }
  };
  return (
    <Secao titulo="Falta receber">
      <p className="break-words">
        O cliente paga <Numero forte>{emReais(p.receber!.centavos)}</Numero>
        {comoPaga(p.receber!.forma)} na porta. Por isso só vai com os da casa.
      </p>
      {oferece && !feito && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={indo} onClick={() => void oferecer()}>
          {indo ? 'Um instante…' : 'Oferecer o Pix'}
        </Button>
      )}
      {feito && (
        <Faixa tom="ok" aoVivo>
          {feito}
        </Faixa>
      )}
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
    </Secao>
  );
}

/** O CEP que o cardápio não obriga, e o serviço exige. */
function OCep({ p, aoMudar }: { p: PedidoPronto; aoMudar: () => void }) {
  const id = useId();
  const [cep, setCep] = useState('');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const numeros = cep.replace(/\D/g, '');
  const guardar = async () => {
    if (indo) return;
    if (numeros.length !== 8) return setErro('São 8 números.');
    setIndo(true);
    setErro('');
    try {
      await apiDeFora.completarCep(p.id, numeros);
      toast.success('CEP guardado.');
      aoMudar();
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui guardar o CEP agora. Tente de novo.'));
    } finally {
      setIndo(false);
    }
  };
  const dica = 'O serviço de entrega não aceita o pedido sem ele.';
  return (
    <Secao titulo="Falta o CEP">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void guardar();
        }}
      >
        <Campo id={id} rotulo="CEP da entrega" dica={dica} erro={erro || undefined}>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={id}
              inputMode="numeric"
              autoComplete="off"
              className="w-36 font-mono"
              value={numeros.length > 5 ? `${numeros.slice(0, 5)}-${numeros.slice(5)}` : numeros}
              onChange={(e) => {
                setErro('');
                setCep(e.target.value.replace(/\D/g, '').slice(0, 8));
              }}
              {...ligado(id, { dica, erro: erro || undefined })}
            />
            <Button type="submit" size="sm" variant="outline" disabled={indo}>
              {indo ? 'Um instante…' : 'Guardar o CEP'}
            </Button>
          </div>
        </Campo>
      </form>
    </Secao>
  );
}

function QuemPaga({ p, oferta }: { p: PedidoPronto; oferta: Oferta }) {
  if (oferta.centavos == null || p.taxa == null) return null;
  const d = diferenca(oferta.centavos, p.taxa);
  return (
    <Secao titulo="Quem paga">
      <AConta linhas={[[p.receber ? 'A taxa do cliente' : 'O cliente já pagou de taxa', p.taxa], ['A corrida', oferta.centavos], [d.rotulo, d.centavos]]} />
    </Secao>
  );
}

/** A corrida dos dois contra as duas taxas. */
function QuemPagaOsDois({ dois: { j, ps } }: { dois: OsDois }) {
  const [a, b] = ps.map((x) => x.taxa);
  if (j.centavos == null || a == null || b == null) return null;
  const d = diferenca(j.centavos, a + b);
  return (
    <Secao titulo="Quem paga">
      <AConta linhas={[['Os dois clientes já pagaram de taxa', a + b], ['A corrida dos dois', j.centavos], [d.rotulo, d.centavos]]} />
    </Secao>
  );
}

/** Três valores, um por linha, com o último em destaque. */
export const AConta = ({ linhas }: { linhas: readonly (readonly [string, number | string])[] }) => (
  <ul>
    {linhas.map(([rotulo, valor], i) => (
      <li key={rotulo} className={`flex items-baseline justify-between gap-3 border-border py-2 ${i === linhas.length - 1 ? 'border-t-2 font-bold' : 'border-b'}`}>
        <span className="min-w-0 break-words">{rotulo}</span>
        <Numero forte={i === linhas.length - 1}>{typeof valor === 'number' ? emReais(valor) : valor}</Numero>
      </li>
    ))}
  </ul>
);
