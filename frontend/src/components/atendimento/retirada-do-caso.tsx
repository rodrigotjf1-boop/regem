'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { avisarComprovante } from '@/lib/comprovante';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { ItensDaPerda, type MarcaDaPerda } from '@/components/delivery/itens-da-perda';
import { AvisoDoPix, useAvisoDoPix } from '@/components/delivery/aviso-do-pix';
import { MotivoDoCancelamento, useMotivoDoCancelamento } from '@/components/delivery/motivo-do-cancelamento';
import { horaDaEspera, linhaDosAvisos, marcaDoCliente, situacaoDaEspera, type ClienteDaRetirada, type EsperaDaRetirada } from '@/lib/retirada-espera';
import type { CasoDaFila } from '@/lib/atendimento';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CASO "RETIRADA NÃO BUSCADA" (mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`, "Atendimento, aos 20 minutos"): o
// pedido está pronto e ninguém veio. A equipe fala com o cliente, liga, espera mais 10 minutos ou cancela — pelo MESMO cancelamento
// do painel (a senha de quem libera, o destino dos insumos e "O cliente não veio buscar", que conta para o cliente). Entregue,
// cancelado ou com o cliente na loja, o servidor resolve o caso sozinho.

export function RetiradaDoCaso({
  caso: c,
  agora,
  aoMudar,
  aoFalar,
}: {
  caso: CasoDaFila;
  agora: number;
  aoMudar: () => Promise<void>;
  /** Leva o texto ao campo da conversa do caso; ausente = quem está logado não responde por ali. */
  aoFalar?: (texto: string) => void;
}) {
  const pedidoId = c.pedidoId as string;
  const [lido, setLido] = useState<{ espera: EsperaDaRetirada | null; cliente: ClienteDaRetirada | null } | null>(null);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(() => {
    setErro('');
    void ler(
      () => api.retiradaDoPedido(pedidoId),
      (r: any) => setLido({ espera: r?.espera ?? null, cliente: r?.cliente ?? null }),
      (e) => setErro(handleApiError(e, 'Não consegui ler há quanto tempo o pedido espera.')),
    );
  }, [ler, pedidoId]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler, c.pedidoStatus]);

  const situacao = situacaoDaEspera(lido?.espera, agora);
  const marca = marcaDoCliente(lido?.cliente);
  const avisos = linhaDosAvisos(null, lido?.espera);
  const semEspera = lido !== null && !lido.espera; // já saiu da espera: entregue, cancelado, ou o cliente chegou
  const telefone = String(c.telefone ?? '').replace(/\D/g, '');

  async function esperar() {
    if (enviando) return;
    setEnviando(true);
    try {
      const r: any = await api.esperarMaisRetirada(pedidoId);
      toast.success(`O pedido fica guardado até as ${horaDaEspera(r?.guardadoAte)}. Se ninguém vier, chega outro caso.`);
      await aoMudar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não foi possível guardar o pedido por mais tempo.'));
      carregar();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="space-y-3 rounded-lg border border-border p-3 text-sm" data-retirada-do-caso>
      <h4 className="font-display text-sm font-bold">O pedido espera no balcão</h4>
      {erro ? (
        <p role="alert" className="flex flex-wrap items-center gap-2">
          {erro}
          <Button type="button" size="sm" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        </p>
      ) : semEspera ? (
        <p>Este pedido não está mais esperando o cliente. O caso se resolve sozinho.</p>
      ) : (
        (situacao || marca) && (
          <p className="flex flex-wrap gap-1.5 text-xs font-semibold">
            {situacao && (
              <span className={`rounded-full px-2.5 py-1 ${situacao.nivel === 'nao_buscou' ? 'bg-destructive text-white' : 'bg-yellow-400 text-yellow-950'}`}>
                ⏱ {situacao.texto}
              </span>
            )}
            {situacao?.apoio && <span className="rounded-full bg-info/10 px-2.5 py-1 text-foreground">{situacao.apoio}</span>}
            {marca && <span className="rounded-full bg-warn/15 px-2.5 py-1 text-foreground">{marca}</span>}
          </p>
        )
      )}
      {!semEspera && avisos && <p className="break-words text-xs text-secondary-foreground">{avisos}</p>}
      {!semEspera && (
        <div className="flex flex-wrap gap-2">
          {aoFalar && (
            <Button
              type="button"
              className="flex-auto"
              onClick={() => aoFalar(`Oi${c.cliente ? `, ${c.cliente.trim().split(/\s+/)[0]}` : ''}! Seu pedido está pronto aqui na loja. Você ainda vem buscar?`)}
            >
              Falar com o cliente
            </Button>
          )}
          {telefone.length >= 10 && (
            <a href={`tel:${telefone}`} className={buttonVariants({ variant: 'outline', className: 'flex-auto' })}>
              Ligar
            </a>
          )}
          <Button type="button" variant="outline" className="flex-auto" disabled={enviando} onClick={() => void esperar()}>
            Esperar mais 10 min
          </Button>
          <Button type="button" variant="destructive" className="flex-auto" disabled={enviando} onClick={() => setCancelando(true)}>
            Cancelar: não veio buscar
          </Button>
        </div>
      )}
      {cancelando && (
        <CancelarNaoBuscado
          caso={c}
          cliente={lido?.cliente}
          espera={lido?.espera ?? null}
          aoFechar={() => setCancelando(false)}
          aoCancelar={async () => {
            setCancelando(false);
            await aoMudar();
          }}
        />
      )}
    </section>
  );
}

function CancelarNaoBuscado({
  caso: c,
  cliente,
  espera,
  aoFechar,
  aoCancelar,
}: {
  caso: CasoDaFila;
  cliente: ClienteDaRetirada | null | undefined;
  espera: EsperaDaRetirada | null;
  aoFechar: () => void;
  aoCancelar: () => Promise<void>;
}) {
  // O mesmo motivo do cartão da Retirada: aqui o caso já diz que é uma retirada pronta (o servidor confere de novo).
  const motivo = useMotivoDoCancelamento({
    id: c.pedidoId,
    tipo: 'retirada',
    status: 'pronto',
    canal: c.pedidoCanal ?? c.canal,
    clienteNome: c.cliente,
    clienteTelefone: c.telefone,
    ...(cliente !== undefined ? { naoBusca: cliente, espera } : {}),
  });
  const [senha, setSenha] = useState('');
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (V54)
  const [reaproveitado, setReaproveitado] = useState(true);
  const [perda, setPerda] = useState<MarcaDaPerda[] | null>(null);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const pix = useAvisoDoPix({ pedidoId: c.pedidoId });
  const { setPorQue } = motivo;
  useEffect(() => setPorQue('nao_buscou'), [setPorQue]); // o botão que abriu já diz o porquê

  async function confirmar() {
    if (enviando) return;
    if (!senha.trim()) return setErro('Informe a senha de quem libera.');
    setErro('');
    setEnviando(true);
    try {
      const r: any = await api.cancelarDelivery(
        c.pedidoId as string,
        motivo.escolha.motivo || undefined,
        senha,
        reaproveitado,
        reaproveitado ? null : perda,
        motivo.escolha.naoRetirou,
      );
      toast.success(r?.estoqueAviso ? `Pedido cancelado. ${r.estoqueAviso}` : 'Pedido cancelado.');
      avisarComprovante(r);
      await aoCancelar();
    } catch (e) {
      setErro(handleApiError(e, 'Não foi possível cancelar.'));
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Cancelar o pedido${c.pedidoNumero ? ` #${String(c.pedidoNumero).replace(/^#+/, '')}` : ''}`}
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>
            Voltar
          </Button>
          <Button type="button" variant="destructive" onClick={() => void confirmar()} disabled={enviando || !senha.trim() || !pix.liberado}>
            Cancelar o pedido
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <AvisoDoPix id="caso-retirada-pix" m={pix} />
        <MotivoDoCancelamento id="caso-retirada-motivo" m={motivo} />
        <div className="space-y-1.5">
          <p className="font-semibold">O que aconteceu com os insumos deste pedido?</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Destino dos insumos">
            <button
              type="button"
              aria-pressed={reaproveitado}
              onClick={() => setReaproveitado(true)}
              className={`min-w-[8rem] flex-1 rounded-md border px-2 py-2 text-left ${reaproveitado ? 'border-primary bg-primary/15' : 'border-border text-secondary-foreground'}`}
            >
              ♻️ Reutilizados (ficam no estoque)
            </button>
            <button
              type="button"
              aria-pressed={!reaproveitado}
              onClick={() => setReaproveitado(false)}
              className={`min-w-[8rem] flex-1 rounded-md border px-2 py-2 text-left ${!reaproveitado ? 'border-destructive bg-destructive/10' : 'border-border text-secondary-foreground'}`}
            >
              🗑️ Perda (saem do estoque)
            </button>
          </div>
          {!reaproveitado && <ItensDaPerda pedidoId={c.pedidoId as string} onChange={setPerda} />}
        </div>
        <div className="space-y-1">
          <Label htmlFor="caso-retirada-senha">Senha de quem libera (presidente, gerente ou supervisão)</Label>
          <Input id="caso-retirada-senha" {...campoSenha} value={senha} onChange={(e) => setSenha(e.target.value)} />
        </div>
        {erro && (
          <p role="alert" className="text-destructive">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
