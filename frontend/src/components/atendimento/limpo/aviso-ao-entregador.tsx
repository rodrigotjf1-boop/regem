import { hora } from '@/lib/atendimento';
import { respostaDoAviso, situacaoDoAviso, type Aviso } from '@/components/atendimento/avisar-o-entregador';

/** Um aviso na conversa com o entregador: o que a loja mandou (verde, à direita) e o que ele fez no app (branco, à esquerda). */
export function AvisoAoEntregador({ aviso: a, entregador }: { aviso: Aviso; entregador: string }) {
  const resposta = respostaDoAviso(a);
  const situacao = situacaoDoAviso(a);
  const quem = a.origem === 'robo' ? 'robô' : a.enviadoPor;
  return (
    <div className="space-y-2">
      <div className="ml-auto w-fit min-w-0 max-w-[85%]">
        <div className="rounded-lg rounded-tr-sm bg-[#106454] px-3.5 pb-2 pt-2.5 text-white">
          <p className="break-words font-semibold">{a.rotulo}</p>
          {a.texto && <p className="mt-0.5 whitespace-pre-line break-words">{a.texto}</p>}
          <p className="mt-1 flex min-w-0 flex-wrap justify-end gap-x-1.5 text-xs text-[#d3efe8]">
            {quem && <span className="min-w-0 break-words">{quem}</span>}
            <span className="font-mono">{hora(a.em)}</span>
          </p>
        </div>
        {situacao && <p className="mt-1 break-words text-right text-xs text-secondary-foreground">{situacao}</p>}
      </div>
      {resposta && (
        <div className="w-fit min-w-0 max-w-[85%] rounded-lg rounded-tl-sm border border-border bg-card px-3.5 pb-2 pt-2.5">
          <p className="break-words">{resposta}</p>
          <p className="mt-1 flex min-w-0 flex-wrap justify-end gap-x-1.5 text-xs text-secondary-foreground">
            <span className="min-w-0 break-words">{entregador}</span>
            <span className="font-mono">{hora(a.respondidoEm)}</span>
          </p>
        </div>
      )}
    </div>
  );
}
