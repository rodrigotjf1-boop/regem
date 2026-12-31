'use client';

import { useEffect, useRef, useState } from 'react';
import { Bike } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { MAX_DO_RECADO, avisarOEntregador, type LeituraDoEntregador } from '@/components/atendimento/avisar-o-entregador';
import { STATUS_DO_PEDIDO, nomeDoCliente, numeroDoPedidoDoCaso, type CasoDaFila } from '@/lib/atendimento';
import { AvisoAoEntregador } from './aviso-ao-entregador';
import { soToque } from './escrever';
import { SeparadorDoDia, diaQueComeca } from './separador-do-dia';

/** O recado sem assunto próprio: "Recado do atendimento". */
const RECADO = 'outro';

/** Até 300 letras, sem partir um emoji no meio. */
const cortar = (t: string) => t.slice(0, MAX_DO_RECADO).replace(/[\uD800-\uDBFF]$/, '');

/**
 * A conversa com o entregador do pedido, separada da do cliente: os avisos do robô e da equipe, o que ele fez no app e o recado novo. Com `texto`
 * ("Encaminhar" na mensagem do cliente), o recado já vem escrito: a pessoa confere, muda e envia. Nada vai sozinho.
 */
export function GavetaDoEntregador({
  caso,
  leitura,
  aberto,
  texto,
  aoFechar,
}: {
  caso: CasoDaFila;
  /** A leitura é da região do caso, que também a usa na faixa: uma só, mesmo com a gaveta aberta. */
  leitura: LeituraDoEntregador;
  aberto: boolean;
  texto?: string;
  aoFechar: () => void;
}) {
  const doCliente = (texto ?? '').trim();
  const { dados, erro, ler } = leitura;
  const [motivo, setMotivo] = useState(RECADO);
  const [nota, setNota] = useState(() => cortar(doCliente));
  const [enviando, setEnviando] = useState(false);
  const campo = useRef<HTMLTextAreaElement>(null);
  const fim = useRef<HTMLDivElement>(null);
  const naTela = useRef(false);
  useEffect(() => {
    naTela.current = true;
    return () => {
      naTela.current = false;
    };
  }, []);

  const entregador = dados?.entregador ?? null;
  const nome = entregador?.nome ?? 'Entregador';
  const podeAvisar = aberto && !!entregador && !!dados?.podeAvisar;
  // Os mais antigos em cima, como numa conversa.
  const avisos = [...(dados?.avisos ?? [])].reverse();

  // O formulário só aparece depois da leitura: o foco que a gaveta dá ao abrir ainda não o achava. No toque, o teclado taparia a conversa.
  useEffect(() => {
    if (!podeAvisar || soToque()) return;
    campo.current?.focus({ preventScroll: true });
    campo.current?.setSelectionRange(campo.current.value.length, campo.current.value.length);
  }, [podeAvisar]);

  const ultimo = avisos.at(-1)?.id;
  // Com as chaves: no Chrome de agora o `scrollIntoView` devolve uma promessa, e o React a chamaria ao limpar o efeito (a página caía).
  useEffect(() => {
    fim.current?.scrollIntoView({ block: 'end' });
  }, [ultimo]);

  const faltaRecado = motivo === RECADO && !nota.trim();
  async function enviar() {
    if (enviando || faltaRecado) return;
    setEnviando(true);
    const foi = await avisarOEntregador(caso.id, { motivo, nota });
    setEnviando(false);
    if (!foi || !naTela.current) return; // fechou enquanto mandava: não fecha a gaveta que veio depois
    if (doCliente) return aoFechar(); // encaminhou: volta para a conversa com o cliente
    setNota('');
    setMotivo(RECADO);
    ler();
    if (!soToque()) campo.current?.focus({ preventScroll: true });
  }

  const numero = numeroDoPedidoDoCaso(caso);
  const sobre = [numero && `Pedido ${numero}`, nomeDoCliente(caso), caso.pedidoStatus && (STATUS_DO_PEDIDO[caso.pedidoStatus] ?? caso.pedidoStatus)].filter(Boolean).join(' · ');

  return (
    <Gaveta
      titulo={doCliente ? 'Encaminhar mensagem' : 'Conversa com o entregador'}
      aoFechar={aoFechar}
      rodape={
        podeAvisar && dados ? (
          <form
            // Celular deitado: o formulário rola, para o botão nunca ficar fora da tela.
            className="w-full min-w-0 space-y-2 [@media(max-height:520px)]:max-h-[60dvh] [@media(max-height:520px)]:overflow-y-auto"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            {dados.appLigado === false && (
              <p data-entregador="app-fechado" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-foreground">
                ⚠️ O app dele não dá sinal há mais de 10 minutos: ele pode não ver o aviso. Se for urgente, ligue para ele.
              </p>
            )}
            <div className="space-y-1">
              <label htmlFor={`aviso-motivo-${caso.id}`} className="block text-sm font-semibold">
                Assunto
              </label>
              <Select id={`aviso-motivo-${caso.id}`} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
                {dados.motivos.map((m) => (
                  <option key={m.valor} value={m.valor}>
                    {m.rotulo}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <label htmlFor={`aviso-nota-${caso.id}`} className="block break-words text-sm font-semibold">
                {doCliente ? 'Confira o texto antes de encaminhar' : `Recado para ${nome}${motivo === RECADO ? '' : ' (opcional)'}`}
              </label>
              <textarea
                ref={campo}
                id={`aviso-nota-${caso.id}`}
                rows={doCliente ? 4 : 2}
                maxLength={MAX_DO_RECADO}
                readOnly={enviando}
                value={nota}
                onChange={(e) => setNota(e.target.value)}
                aria-describedby={`aviso-conta-${caso.id}`}
                placeholder="Ex.: levar 1 refrigerante que faltou e o troco"
                className="block w-full min-w-0 resize-y rounded-md border border-input bg-card px-3 py-2 text-base placeholder:text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id={`aviso-conta-${caso.id}`} className="min-w-0 flex-1 basis-24 text-xs text-secondary-foreground">
                <span className="whitespace-nowrap font-mono">
                  {nota.length} / {MAX_DO_RECADO}
                </span>
                {doCliente.length > MAX_DO_RECADO && ' A mensagem do cliente era maior e foi cortada aqui.'}
              </p>
              <Button type="submit" disabled={enviando || faltaRecado} aria-busy={enviando}>
                {enviando ? 'Enviando…' : 'Enviar ao entregador'}
              </Button>
            </div>
          </form>
        ) : aberto && dados?.porQueNao ? (
          <p className="w-full break-words text-sm text-secondary-foreground">{dados.porQueNao}</p>
        ) : undefined
      }
    >
      {/* O fundo da conversa vai até as bordas da gaveta (o corpo dela tem 1,25 rem dos lados e 1 rem em cima e embaixo). */}
      <div className="-mx-5 -my-4 min-h-[calc(100%+2rem)] space-y-4 bg-[#f2f5f8] px-5 py-4">
        {!dados ? (
          erro ? (
            <div role="alert" className="space-y-3 py-6 text-center">
              <p className="break-words">{erro}</p>
              <Button type="button" variant="outline" onClick={ler}>
                Tentar de novo
              </Button>
            </div>
          ) : (
            <p role="status" className="py-6 text-center text-secondary-foreground">
              Lendo a conversa com o entregador…
            </p>
          )
        ) : !entregador ? (
          <p className="break-words py-6 text-center text-secondary-foreground">O pedido não está com um entregador pelo app.</p>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-card p-3">
              <span aria-hidden="true" className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-[#d9f0ea] text-[#0f5f4d]">
                <Bike className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="break-words font-semibold">{nome}</p>
                <p className="break-words text-sm text-secondary-foreground">{sobre}</p>
              </div>
            </div>
            <p className="text-center text-xs text-secondary-foreground">
              O aviso chega no app do entregador com o pedido. Ele pode ligar, mandar mensagem ou avisar o cliente que está a caminho, que chegou ou que teve um imprevisto. O que ele fizer
              aparece aqui.
            </p>
            {erro && (
              <p role="alert" className="break-words text-center text-sm text-destructive">
                Não consegui atualizar agora: esta é a última leitura. {erro}
              </p>
            )}
            {avisos.length === 0 ? (
              <p className="py-4 text-center text-secondary-foreground">Nenhum aviso ainda.</p>
            ) : (
              <ul className="space-y-4" aria-label="Avisos ao entregador">
                {avisos.map((a, i) => {
                  const dia = diaQueComeca(a.em, avisos[i - 1]?.em);
                  return (
                    <li key={a.id} className="space-y-4">
                      {dia && <SeparadorDoDia rotulo={dia} />}
                      <AvisoAoEntregador aviso={a} entregador={nome} />
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        <div ref={fim} />
      </div>
    </Gaveta>
  );
}
