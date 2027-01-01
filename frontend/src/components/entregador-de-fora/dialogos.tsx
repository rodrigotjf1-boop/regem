'use client';

import { useId, useRef, useState } from 'react';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { emReais } from '@/lib/conciliacao';
import { aTempo, lojaDe, oPedido, ondeVai, precoDaRecusa, type Oferta, type PedidoPronto, type PlanoDaCasa, type PrecoNovo, type QuemLeva, type ServicoNosAjustes } from '@/lib/entregador-de-fora';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Quadro } from '@/components/dados-da-loja/pecas';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Dica, Numero } from '@/components/preparo/pecas';
import { useEnvio, type DoDialogo } from './pecas';

// OS DIÁLOGOS DO "QUEM LEVA?": chamar com o PIN, pedir ao presidente, esperar alguém da casa e contratar o serviço. Nada sai antes do botão, e
// a porta confere tudo de novo com o pedido daquela hora.

type DoPedido = DoDialogo & { p: PedidoPronto; r: QuemLeva };

/**
 * Chamar, por um valor: o que está escrito aqui é o que o PIN aprova. A lista que relê por baixo não troca o valor, e o preço que mudou pede
 * outra aprovação. Sem resposta, tocar de novo leva a mesma `chave`, e o servidor devolve a corrida que já existe.
 */
export function Chamar({ p, r, oferta, aoMudar, aoFechar }: DoPedido & { oferta: Oferta & { centavos: number } }) {
  const id = useId();
  const loja = lojaDe(p, r);
  const [preco, setPreco] = useState<PrecoNovo>({ precoId: oferta.precoId, centavos: oferta.centavos, chega: oferta.chega });
  const [antes, setAntes] = useState<number | null>(null);
  const chave = useRef('');
  chave.current ||= uuid();
  const pin = usePin(apiDeFora.frase);
  const envio = useEnvio({ aoMudar, aoFechar }, pin);
  const pronto = pin.completo && !pin.travado;
  const atrasoMin = p.prometidoEm ? Math.max(0, Math.ceil((Date.parse(preco.chega) - Date.parse(p.prometidoEm)) / 60_000)) : 0;

  const chamar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDeFora.chamar({ chave: chave.current, pedidoId: p.id, precoId: preco.precoId, centavos: preco.centavos, pin: pin.pin }),
      ({ corrida }) => {
        if (corrida.situacao === 'recusada') toast.error(corrida.motivo ? `${corrida.motivo} Nada foi cobrado.` : 'O iFood não aceitou a corrida. Nada foi cobrado.', 9000);
        else if (corrida.situacao === 'a_conferir') toast.info('A resposta do iFood se perdeu. Não chamo outra sozinho: acompanhe em Delivery › Entregadores.', 9000);
        else toast.success('Chamado. O cliente é avisado quando o pedido sair.', 6000);
        aoMudar();
        aoFechar();
      },
      (e) => {
        const novo = e.code === 'PRECO_MUDOU' ? precoDaRecusa(e.details) : null;
        if (!novo) return false;
        setAntes(preco.centavos);
        setPreco(novo);
        chave.current = uuid();
        return true;
      },
    );
  };

  return (
    <Quadro titulo="Chamar de fora" botao={`Chamar por ${emReais(preco.centavos)}`} pronto={pronto} envio={envio} p={pin} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={chamar}>
      {antes !== null && (
        <Faixa tom="aviso" titulo="O preço mudou" aoVivo>
          Era {emReais(antes)}, e agora é {emReais(preco.centavos)}. Se servir, digite o PIN de novo.
        </Faixa>
      )}
      <Pares>
        <Par rotulo="Quem">{oferta.servico}</Par>
        <Par rotulo="O pedido">
          {oPedido(p)}, {ondeVai(p, r.lojas)}
        </Par>
        <Par rotulo="Entrega">{aTempo({ chega: preco.chega, atrasoMin }, p, loja.fuso)}</Par>
        <Par rotulo="Preço">
          <Numero forte>{emReais(preco.centavos)}</Numero>
        </Par>
        {loja.gasto != null && r.ajustes.tetoDia != null && (
          <Par rotulo="Hoje na loja">
            <Numero>{emReais(loja.gasto)}</Numero> de <Numero>{emReais(r.ajustes.tetoDia)}</Numero>
          </Par>
        )}
      </Pares>
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Chamar um entregador de fora" aoConfirmar={chamar} />
    </Quadro>
  );
}

/** O gerente pede, e quem chama é o presidente (EF-1). */
export function PedirAoPresidente({ p, r, oferta, aoMudar, aoFechar }: DoPedido & { oferta: Oferta }) {
  const envio = useEnvio({ aoMudar, aoFechar });
  const pedir = () =>
    void envio.mandar(
      () => apiDeFora.pedir(p.id, oferta.precoId),
      () => {
        toast.success('Pedido mandado ao presidente.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Pedir ao presidente" botao="Pedir" pronto envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={pedir}>
      <Pares>
        <Par rotulo="Quem">{oferta.servico}</Par>
        <Par rotulo="O pedido">
          {oPedido(p)}, {ondeVai(p, r.lojas)}
        </Par>
        <Par rotulo="Entrega">{aTempo(oferta, p, lojaDe(p, r).fuso)}</Par>
        {oferta.centavos != null && (
          <Par rotulo="Preço">
            <Numero forte>{emReais(oferta.centavos)}</Numero>
          </Par>
        )}
      </Pares>
      <Dica>Aparece para o presidente no Painel do Delivery. Ele ainda não recebe aviso no celular.</Dica>
    </Quadro>
  );
}

/** A loja espera alguém da casa, e o Regem para de propor o de fora neste pedido. */
export function Esperar({ p, r, quem, aoMudar, aoFechar }: DoPedido & { quem: PlanoDaCasa }) {
  const id = useId();
  const nome = quem.nome.trim().split(/\s+/)[0];
  const podeAvisar = !p.deFora;
  const [avisar, setAvisar] = useState(podeAvisar && quem.atrasoMin > 0);
  const envio = useEnvio({ aoMudar, aoFechar });
  const esperar = () =>
    void envio.mandar(
      () => apiDeFora.esperar(p.id, quem.id, avisar),
      ({ aviso }) => {
        if (aviso && !aviso.saiu) toast.info(`Fica com ${nome}. O cliente não foi avisado${aviso.motivo ? `: ${aviso.motivo}` : ''}.`, 9000);
        else toast.success(`Fica com ${nome}.${aviso ? ' O cliente foi avisado.' : ''}`);
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo={`Esperar ${nome}`} botao={`Esperar ${nome}`} pronto envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={esperar}>
      <p className="break-words">
        {oPedido(p)}. {aTempo(quem, p, lojaDe(p, r).fuso)}.
      </p>
      {podeAvisar && (
        <label htmlFor={`${id}-avisar`} className="flex min-h-11 cursor-pointer items-center gap-3">
          <input id={`${id}-avisar`} type="checkbox" checked={avisar} onChange={(e) => setAvisar(e.target.checked)} className="h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
          <span className="min-w-0 break-words">Avisar o cliente da hora nova</span>
        </label>
      )}
      <Dica>Enquanto esperar, não proponho um de fora neste pedido.</Dica>
    </Quadro>
  );
}

const PASSOS = ['Entre no Portal do Parceiro, com a conta da loja.', 'Procure "Sob Demanda" e aceite o contrato.', 'Volte aqui e toque em "Já contratei".'];

/** O contrato é da loja com o serviço, no site dele. Aqui o Regem só pergunta se já vale, e liga com a resposta. */
export function Contratar({ loja, aoLigar, aoMudar, aoFechar }: DoDialogo & { loja: { id: string; nome: string }; aoLigar?: (s: ServicoNosAjustes) => void }) {
  const envio = useEnvio({ aoMudar, aoFechar });
  const conferir = () =>
    void envio.mandar(
      () => apiDeFora.conferirServico(loja.id),
      ({ servico }) => {
        aoLigar?.(servico);
        aoMudar();
        if (!servico.ligado || servico.resposta !== 'pronto') return envio.setErro(servico.motivo ?? 'O iFood ainda não mostra o serviço nesta loja. Tente daqui a pouco.');
        toast.success(`O iFood Sob Demanda está ligado: ${loja.nome}.`);
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Contratar o iFood Sob Demanda" botao="Já contratei" pronto envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={conferir}>
      <p className="break-words font-semibold">{loja.nome}</p>
      <ol className="list-decimal space-y-1.5 pl-5">
        {PASSOS.map((t) => (
          <li key={t} className="break-words">
            {t}
          </li>
        ))}
      </ol>
      <Dica>Não tem mensalidade. Só paga por corrida. "Já contratei" só pergunta ao iFood: não chama ninguém.</Dica>
    </Quadro>
  );
}
