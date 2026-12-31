import type { ReactNode } from 'react';
import { ChevronRight, CircleAlert, MessageCircle, Motorbike, ReceiptText } from 'lucide-react';
import { STATUS_DO_PEDIDO, nomeDoProblema, numeroDoPedidoDoCaso, type CasoDaFila } from '@/lib/atendimento';
import { cn } from '@/lib/utils';
import type { Folga } from './cabecalho-do-caso';
import type { GavetaDoCaso } from './tipos';

/** Do que se trata, em até três botões: o problema, o pedido e o entregador. Cada um abre a sua gaveta. */
export function FaixaDeContexto({
  caso: c,
  situacaoDoPedido,
  entregador,
  respondeu,
  folga,
  aoAbrir,
}: {
  caso: CasoDaFila;
  situacaoDoPedido: string | null;
  /** O nome de quem está na rua com o pedido; `null` = o pedido não está na rua. */
  entregador: string | null;
  /** Ele fez algo com um aviso desde a última vez que a pessoa abriu a conversa com ele. */
  respondeu: boolean;
  folga: Folga;
  aoAbrir: (g: GavetaDoCaso) => void;
}) {
  const estreita = folga === 'estreita';
  const comIcone = folga === 'larga';
  const numero = numeroDoPedidoDoCaso(c);
  const situacao = situacaoDoPedido ? STATUS_DO_PEDIDO[situacaoDoPedido] ?? situacaoDoPedido : null;
  // Com os três no estreito, o problema ganha uma linha só para ele.
  const problemaNumaLinha = estreita && !!entregador;
  return (
    <div
      role="group"
      aria-label="Sobre este atendimento"
      className={cn(
        'grid flex-none border-b border-border bg-card py-1 sm:px-2',
        estreita ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : entregador ? 'grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]',
      )}
    >
      <Parte
        qual="problema"
        icone={<CircleAlert className="h-5 w-5" />}
        cor="bg-[#FFF1D6] text-[#905E0E]"
        comIcone={comIcone}
        rotulo="Problema"
        valor={nomeDoProblema(c)}
        numaLinha={problemaNumaLinha}
        aoTocar={() => aoAbrir('problema')}
      />
      <Parte
        qual="pedido"
        icone={<ReceiptText className="h-5 w-5" />}
        cor="bg-[#EAF0FB] text-[#3D6293]"
        comIcone={comIcone}
        rotulo={numero ? `Pedido ${numero}` : 'Pedido'}
        valor={situacao ?? (numero ? 'Ver o pedido' : 'Sem pedido')}
        corDoValor={situacaoDoPedido === 'cancelado' ? 'text-destructive' : situacao ? 'text-[#086B55]' : undefined}
        risco={!problemaNumaLinha}
        desligado={!c.pedidoId}
        aoTocar={() => aoAbrir('pedido')}
      />
      {entregador && (
        <Parte
          qual="entregador"
          icone={<Motorbike className="h-5 w-5" />}
          cor="bg-[#DEF4EE] text-[#086B55]"
          comIcone={comIcone}
          rotulo={respondeu ? 'Entregador respondeu' : 'Entregador'}
          valor={entregador}
          sinal={
            <span className="relative flex-none" data-respondeu={respondeu || undefined}>
              <MessageCircle aria-hidden="true" className="h-4 w-4 text-[#086B55]" />
              {respondeu && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-card bg-destructive" />}
            </span>
          }
          risco
          aoTocar={() => aoAbrir('entregador')}
        />
      )}
    </div>
  );
}

function Parte({
  qual,
  icone,
  cor,
  comIcone,
  rotulo,
  valor,
  corDoValor,
  sinal = <ChevronRight aria-hidden="true" className="h-4 w-4 flex-none text-secondary-foreground" />,
  risco = false,
  numaLinha = false,
  desligado = false,
  aoTocar,
}: {
  qual: GavetaDoCaso;
  icone: ReactNode;
  cor: string;
  comIcone: boolean;
  rotulo: string;
  valor: string;
  corDoValor?: string;
  sinal?: ReactNode;
  /** O traço que separa da parte da esquerda. */
  risco?: boolean;
  numaLinha?: boolean;
  desligado?: boolean;
  aoTocar: () => void;
}) {
  return (
    <div className={cn('min-w-0 py-1', risco && 'border-l border-border', numaLinha && 'col-span-2 py-0')}>
      <button
        type="button"
        data-contexto={qual}
        aria-haspopup="dialog"
        disabled={desligado}
        onClick={aoTocar}
        className="flex h-full min-h-11 w-full min-w-0 items-center gap-3 rounded-md px-3 py-1 text-left hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:hover:bg-transparent"
      >
        {comIcone && (
          <span aria-hidden="true" className={cn('grid h-9 w-9 flex-none place-items-center rounded-lg', cor)}>
            {icone}
          </span>
        )}
        <span className="min-w-0">
          <span className={numaLinha ? 'sr-only' : 'block break-words text-xs text-secondary-foreground'}>{rotulo} </span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={cn('min-w-0 break-words text-sm font-semibold leading-tight', corDoValor, desligado && !corDoValor && 'font-medium text-secondary-foreground')}>{valor}</span>
            {!desligado && sinal}
          </span>
        </span>
      </button>
    </div>
  );
}
