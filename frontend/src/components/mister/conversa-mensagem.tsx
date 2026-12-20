'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';
import { emPedacos, horaDaMensagem, type MensagemDaConversa } from '@/lib/conversa-do-mister';

// UMA MENSAGEM DA CONVERSA COM O MISTER (AG2): o texto, os botões, o link e o gráfico ou o PDF. O que veio do WhatsApp diz de onde
// veio; os botões de lá não se repetem aqui (o que espera resposta está em "Para você").

export function MensagemDoMister({ mensagem: m, ocupado, aoTocar, aoPedirPin }: { mensagem: MensagemDaConversa; ocupado: boolean; aoTocar: (botao: string) => void; aoPedirPin: (item: string) => void }) {
  const minha = m.de === 'pessoa';
  return (
    <li data-mensagem={m.id} className={cn('flex min-w-0', minha && 'justify-end')}>
      <div className={cn('min-w-0 max-w-[85%] rounded-lg border px-3 py-2 text-sm', minha ? 'border-primary/40 bg-primary/10' : 'border-border bg-card')}>
        <span className="sr-only">{minha ? 'Você:' : 'Mister:'}</span>
        {m.arquivo && <Arquivo arquivo={m.arquivo} legenda={m.texto} />}
        {m.endereco && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={m.endereco} alt={m.texto || 'A tela do Regem, com os passos numerados'} loading="lazy" className="mb-2 h-auto max-w-full rounded-md border border-border" />
        )}
        {m.texto && <Texto texto={m.texto} />}
        {(m.botoes?.length || m.pin || m.link) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {m.botoes?.map((b, i) => (
              <Button key={b.id} type="button" variant={i === 0 ? 'default' : 'outline'} className="h-auto min-h-11 max-w-full whitespace-normal" disabled={ocupado} onClick={() => aoTocar(b.id)}>
                {b.titulo}
              </Button>
            ))}
            {m.pin && (
              <Button type="button" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={ocupado} onClick={() => aoPedirPin(m.pin!)}>
                🔒 Conferir e responder com o PIN
              </Button>
            )}
            {m.link && (
              <a href={m.link.url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline' }), 'h-auto min-h-11 max-w-full whitespace-normal')}>
                {m.link.titulo}
              </a>
            )}
          </div>
        )}
        <p className={`mt-1 text-right text-xs ${texto2}`}>
          {m.onde === 'whatsapp' && 'WhatsApp · '}
          <time dateTime={m.em}>{horaDaMensagem(m.em)}</time>
        </p>
      </div>
    </li>
  );
}

function Texto({ texto }: { texto: string }) {
  return (
    <p className="whitespace-pre-line break-words">
      {emPedacos(texto).map((p, i) =>
        p.tipo === 'link' ? (
          // O endereço comprido cabe numa linha, com reticências (inteiro no `title` e ao copiar).
          <a key={i} href={p.v} title={p.v} target="_blank" rel="noopener noreferrer" className="inline-block max-w-full truncate align-bottom font-semibold underline underline-offset-2">
            {p.v}
          </a>
        ) : p.tipo === 'forte' ? (
          <b key={i}>{p.v}</b>
        ) : p.tipo === 'leve' ? (
          <i key={i}>{p.v}</i>
        ) : (
          <span key={i}>{p.v}</span>
        ),
      )}
    </p>
  );
}

/** O gráfico aparece na conversa; o PDF abre noutra aba. Os dois vêm com o login de quem está na tela. */
function Arquivo({ arquivo, legenda }: { arquivo: NonNullable<MensagemDaConversa['arquivo']>; legenda: string }) {
  const imagem = arquivo.tipo.startsWith('image/');
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [abrindo, setAbrindo] = useState(false);

  const carregar = useCallback(() => {
    let vivo = true;
    let meu: string | null = null;
    setErro('');
    api.misterArquivoDaConversaUrl(arquivo.id).then(
      (u) => {
        meu = u;
        if (vivo) setUrl(u);
        else URL.revokeObjectURL(u);
      },
      (e) => vivo && setErro(e instanceof Error ? e.message : 'Não consegui abrir agora.'),
    );
    return () => {
      vivo = false;
      if (meu) URL.revokeObjectURL(meu);
    };
  }, [arquivo.id]);
  useEffect(() => (imagem ? carregar() : undefined), [imagem, carregar]);

  const abrirPdf = async () => {
    setAbrindo(true);
    setErro('');
    try {
      window.open(await api.misterArquivoDaConversaUrl(arquivo.id), '_blank');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui abrir o PDF agora.');
    } finally {
      setAbrindo(false);
    }
  };

  return (
    <div className="mb-2 min-w-0">
      {imagem ? (
        url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={legenda || 'Gráfico que o Mister montou'} className="h-auto max-w-full rounded-md border border-border" />
        ) : (
          !erro && <div className="h-40 w-64 max-w-full animate-pulse rounded-md bg-muted" role="status" aria-label="Carregando o gráfico" />
        )
      ) : (
        <Button type="button" variant="outline" className="max-w-full" title={arquivo.nome} disabled={abrindo} onClick={() => void abrirPdf()}>
          <span className="min-w-0 truncate">📄 {abrindo ? 'Abrindo…' : `Abrir ${arquivo.nome}`}</span>
        </Button>
      )}
      {erro && (
        <div role="alert" className="text-sm">
          <p className="break-words">{erro}</p>
          {imagem && (
            <Button type="button" variant="outline" size="sm" className="mt-1" onClick={carregar}>
              Tentar de novo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
