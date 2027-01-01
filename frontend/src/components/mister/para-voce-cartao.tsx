'use client';

import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { NIVEL_DO_BOTAO, instanteEscrito, prazoEscrito, type CartaoParaVoce } from '@/lib/para-voce';

// MISTER › PARA VOCÊ — UM CARTÃO (protótipo `mockups/regem-mister-para-voce.html`): o que aconteceu, até quando responder, o que
// acontece se ninguém responder e os botões, cada um dizendo se é um toque ou se pede o PIN. O servidor manda o que a pessoa
// pode fazer com ele; o cartão não deduz nada.

export type AcaoDoCartao =
  | { tipo: 'tocar'; botao: string }
  | { tipo: 'pin' }
  | { tipo: 'ciente' }
  | { tipo: 'agoraNao' }
  | { tipo: 'calar' }
  | { tipo: 'detalhe' }
  | { tipo: 'conversar' }
  | { tipo: 'deNovo' }
  | { tipo: 'fezFalta'; sim: boolean };

const discreto = `inline-flex min-h-10 items-center rounded-md text-sm font-semibold underline underline-offset-4 ${texto2} hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50`;

export function CartaoDoParaVoce({ cartao: c, ocupado, semWhatsapp, aoAgir }: { cartao: CartaoParaVoce; ocupado: boolean; semWhatsapp: boolean; aoAgir: (a: AcaoDoCartao) => void }) {
  const idDoTitulo = `pv-${c.id.replace(/[^a-zA-Z0-9-]/g, '-')}`;
  return (
    <li
      data-cartao={c.id}
      tabIndex={-1}
      className={cn('min-w-0 rounded-lg border border-border bg-card p-4 outline-none focus:ring-2 focus:ring-ring', c.obrigatorio && 'border-l-4 border-l-destructive')}
      aria-labelledby={idDoTitulo}
      aria-busy={ocupado}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {c.obrigatorio && <Selo tom="critico">🔒 Aviso obrigatório</Selo>}
        {c.area && <Selo>{c.area}</Selo>}
        {c.loja && <Selo quebrar>{c.loja}</Selo>}
        {c.situacao === 'feita' && <Selo tom="ok">Respondido</Selo>}
      </div>

      <h3 id={idDoTitulo} className="mt-2 break-words font-display text-base font-bold">
        {c.titulo}
      </h3>
      {c.porque && <p className={`mt-1 max-w-3xl whitespace-pre-line break-words text-sm ${texto2}`}>{c.porque}</p>}

      {(c.ate || c.semResposta) && (
        <dl className="mt-2 grid max-w-3xl gap-1 text-sm">
          {c.ate && (
            <div className="min-w-0 break-words">
              <dt className="inline font-semibold">Responder até:</dt> <dd className="inline">{prazoEscrito(c.ate)}</dd>
            </div>
          )}
          {c.semResposta && (
            <div className="min-w-0 break-words">
              <dt className="inline font-semibold">Se ninguém responder:</dt> <dd className="inline">{c.semResposta}</dd>
            </div>
          )}
        </dl>
      )}
      {c.nota && <p className="mt-2 max-w-3xl break-words rounded-md bg-secondary px-3 py-2 text-sm">{c.nota}</p>}
      {/* O plano pronto (P55): "Abrir no Liame". Só o endereço https que o servidor conferiu; abre fora do Regem. */}
      {c.link && c.link.url.startsWith('https://') && (
        <p className="mt-2 text-sm">
          <a
            href={c.link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center break-words font-bold text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {c.link.titulo} ↗
          </a>
        </p>
      )}

      {(c.botoes.length > 0 || c.podeCiente || c.podeAgoraNao || c.podeRefazer || c.perguntaSeFezFalta) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.botoes.map((b, i) => (
            <Button
              key={b.id}
              type="button"
              variant={i === 0 ? 'default' : 'outline'}
              className="h-auto min-h-11 max-w-full flex-col gap-0 whitespace-normal break-words py-1.5 text-center"
              disabled={ocupado || (semWhatsapp && b.nivel !== 'conversa')}
              onClick={() => aoAgir(b.nivel === 'pin' ? { tipo: 'pin' } : { tipo: 'tocar', botao: b.id })}
            >
              <span>{b.titulo}</span>
              <span className="text-xs font-normal">
                {(b.nivel === 'pin' || b.nivel === 'ao_pin') && '🔒 '}
                {NIVEL_DO_BOTAO[b.nivel]}
              </span>
            </Button>
          ))}
          {c.podeRefazer && (
            <Button type="button" variant="outline" disabled={ocupado || semWhatsapp} onClick={() => aoAgir({ tipo: 'deNovo' })}>
              Montar de novo
            </Button>
          )}
          {c.perguntaSeFezFalta && (
            <>
              <Button type="button" variant="outline" disabled={ocupado} onClick={() => aoAgir({ tipo: 'fezFalta', sim: true })}>
                Fez falta
              </Button>
              <Button type="button" variant="outline" disabled={ocupado} onClick={() => aoAgir({ tipo: 'fezFalta', sim: false })}>
                Tudo bem
              </Button>
            </>
          )}
          {c.podeCiente && (
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => aoAgir({ tipo: 'ciente' })}>
              Ciente
            </Button>
          )}
          {c.podeAgoraNao && (
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => aoAgir({ tipo: 'agoraNao' })}>
              Agora não
            </Button>
          )}
        </div>
      )}

      <div className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm ${texto2}`}>
        <button type="button" className={discreto} disabled={ocupado} onClick={() => aoAgir({ tipo: 'detalhe' })}>
          Ver de onde veio
        </button>
        {(c.situacao === 'espera' || c.situacao === 'andamento') && (
          <button type="button" className={discreto} disabled={ocupado} onClick={() => aoAgir({ tipo: 'conversar' })}>
            Falar disto
          </button>
        )}
        {c.podeCalar && (
          <button type="button" className={discreto} disabled={ocupado} onClick={() => aoAgir({ tipo: 'calar' })}>
            Não me mande isso
          </button>
        )}
        <span>desde {instanteEscrito(c.desde)}</span>
      </div>
    </li>
  );
}
