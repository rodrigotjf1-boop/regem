'use client';

import { useEffect, useRef, useState } from 'react';
import { api, handleApiError } from '@/lib/api';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { instanteEscrito, prazoEscrito, rotaDoItem, semNegrito, temUltimoDia, type CartaoParaVoce, type DetalheDoCartao, type RespostaDoMister } from '@/lib/para-voce';

// MISTER › PARA VOCÊ — os diálogos curtos e a gaveta "De onde veio" (protótipo `mockups/regem-mister-para-voce.html`).

const escolha = 'h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-left';

export type QuandoVolta = 'amanha' | 'ultimo_dia' | 'nunca';
/** "Agora não": quando o Mister volta a falar deste caso. "No último dia" só com o dia marcado e com folga. */
export function DialogoAgoraNao({ cartao, ocupado, aoEscolher, aoFechar }: { cartao: CartaoParaVoce; ocupado: boolean; aoEscolher: (q: QuandoVolta) => void; aoFechar: () => void }) {
  const ultimo = temUltimoDia(cartao.ate);
  return (
    <Dialogo
      titulo="Quando eu volto a falar disto?"
      aoFechar={aoFechar}
      voltarPara="t-espera"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <p className={`break-words text-sm ${texto2}`}>
        {cartao.titulo}
        {cartao.ate ? ` · responder até ${prazoEscrito(cartao.ate)}` : ''}
      </p>
      <div className="mt-3 grid gap-2">
        <Button type="button" variant={ultimo ? 'outline' : 'default'} className={escolha} disabled={ocupado} onClick={() => aoEscolher('amanha')}>
          Amanhã de manhã
        </Button>
        {ultimo && (
          <Button type="button" className={escolha} data-foco-inicial disabled={ocupado} onClick={() => aoEscolher('ultimo_dia')}>
            No último dia com folga
          </Button>
        )}
        <Button type="button" variant="outline" className={escolha} disabled={ocupado} onClick={() => aoEscolher('nunca')}>
          Não falar mais deste caso
        </Button>
      </div>
    </Dialogo>
  );
}

export type OQueCalar = 'hoje' | 'caso' | 'area';
/** "Não me mande isso": o que para de ir ao WhatsApp. Na tela, continua. */
export function DialogoCalar({ cartao, ocupado, aoEscolher, aoFechar }: { cartao: CartaoParaVoce; ocupado: boolean; aoEscolher: (o: OQueCalar) => void; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="O que eu paro de mandar?"
      aoFechar={aoFechar}
      voltarPara="t-espera"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <p className={`text-sm ${texto2}`}>Continua aparecendo aqui na tela. Só deixa de ir para o WhatsApp.</p>
      <div className="mt-3 grid gap-2">
        <Button type="button" variant="outline" className={escolha} disabled={ocupado} onClick={() => aoEscolher('hoje')}>
          Só hoje
        </Button>
        {cartao.fonte === 'aviso' && (
          <Button type="button" variant="outline" className={escolha} disabled={ocupado} onClick={() => aoEscolher('caso')}>
            Só este caso
          </Button>
        )}
        {cartao.area && (
          <Button type="button" variant="outline" className={escolha} disabled={ocupado} onClick={() => aoEscolher('area')}>
            Tudo de {cartao.area}
          </Button>
        )}
      </div>
      {cartao.area && <p className={`mt-3 text-sm ${texto2}`}>Se parar com a área inteira, uma vez por mês eu lembro que está parado. Os avisos obrigatórios continuam.</p>}
    </Dialogo>
  );
}

/** O que o Mister respondeu ao toque, quando não cabe num aviso rápido: o texto inteiro, os botões da continuação e o link. */
export function DialogoResposta({ respostas, ocupado, aoTocar, aoFechar }: { respostas: RespostaDoMister[]; ocupado: boolean; aoTocar: (botao: string) => void; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="O Mister respondeu"
      aoFechar={aoFechar}
      voltarPara="t-espera"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="grid gap-4" role="status">
        {respostas.map((r, i) => (
          <div key={i} className="min-w-0">
            <p className="whitespace-pre-line break-words text-sm">{semNegrito(r.texto)}</p>
            {(r.botoes?.length || r.link) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {r.botoes?.map((b, j) => (
                  <Button key={b.id} type="button" variant={j === 0 ? 'default' : 'outline'} className="h-auto min-h-11 max-w-full whitespace-normal" disabled={ocupado} onClick={() => aoTocar(b.id)}>
                    {b.titulo}
                  </Button>
                ))}
                {r.link && (
                  <a href={r.link.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'outline' })}>
                    {r.link.titulo}
                  </a>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </Dialogo>
  );
}

/** "De onde veio": o que o Regem viu, por que chegou até a pessoa e o caminho, do registro — nada escrito pela IA. */
export function GavetaDeOndeVeio({ cartao, aoFechar }: { cartao: CartaoParaVoce; aoFechar: () => void }) {
  const [d, setD] = useState<DetalheDoCartao | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const carregar = () => {
    setErro('');
    void ler(
      () => api.get(rotaDoItem(cartao.id)) as Promise<DetalheDoCartao>,
      setD,
      (e) => setErro(handleApiError(e, 'Não consegui ler agora.')),
    );
  };
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
    // Só na abertura: a gaveta é de um cartão só.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const titulo = 'font-display text-sm font-bold';
  return (
    <Gaveta
      titulo="De onde veio"
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara="t-espera"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <p className="break-words font-display text-base font-bold">{cartao.titulo}</p>
      {erro ? (
        <div className="mt-4" role="alert">
          <p className="break-words text-sm">{erro}</p>
          <Button type="button" variant="outline" className="mt-2" onClick={carregar}>
            Tentar de novo
          </Button>
        </div>
      ) : !d ? (
        <div className="mt-4">
          <SkeletonList rows={2} />
        </div>
      ) : (
        <div className="mt-4 grid gap-5 text-sm">
          <section>
            <h3 className={titulo}>O que o Regem viu</h3>
            <p className="mt-1 whitespace-pre-line break-words">{d.cartao.porque ?? d.cartao.titulo}</p>
            <p className={`mt-1 ${texto2}`}>desde {instanteEscrito(d.cartao.desde)}</p>
          </section>
          <section>
            <h3 className={titulo}>Por que chegou até você</h3>
            <p className="mt-1 break-words">{d.porQue}</p>
          </section>
          <section>
            <h3 className={titulo}>O caminho</h3>
            <ol className="mt-1 grid gap-2 border-l-2 border-border pl-4">
              {d.caminho.map((p, i) => (
                <li key={`${p.quando}-${i}`} className="min-w-0 break-words">
                  {p.texto}
                  <span className={`block ${texto2}`}>{instanteEscrito(p.quando)}</span>
                </li>
              ))}
              {d.cartao.situacao === 'espera' && <li className={texto2}>A sua resposta</li>}
            </ol>
          </section>
        </div>
      )}
    </Gaveta>
  );
}
