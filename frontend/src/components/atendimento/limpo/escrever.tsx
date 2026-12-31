'use client';

import { useLayoutEffect, type ReactNode } from 'react';
import { LoaderCircle, SendHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Copiloto } from '@/components/atendimento/botao-copiloto';
import { Emojis } from './emojis';
import { LinhaDaConversa } from './linha-da-conversa';
import { RespostasRapidas } from './respostas-rapidas';
import type { useTextoDaConversa } from './use-texto-da-conversa';

/** O campo cresce até ~5 linhas; depois rola por dentro. */
const ALTURA_MAX = 140;
/** A contagem de letras só aparece perto do limite: antes disso é só ruído. */
const PERTO_DO_LIMITE = 0.7;

/** Tela de toque sem mouse: o Enter do teclado do celular quebra a linha, e quem envia é o botão. */
export const soToque = () => window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * A BARRA DE ESCREVER, uma só para todas as conversas do caso: ⚡ respostas rápidas, 📎 foto (onde o canal aceita), o campo, 🙂 e Enviar. Os avisos do
 * canal vêm em `linhas`, logo acima. Aqui não se envia nada: cada conversa confere as regras do canal dela.
 */
export function Escrever({
  escrita,
  aoEnviar,
  enviando,
  rotulo,
  exemplo,
  enviarPor = 'Enviar',
  prontas,
  copiloto,
  foto,
  onPaste,
  limite,
  maxLength,
  descritoPor,
  linhas,
  aviso,
  aoTirarAviso,
}: {
  escrita: ReturnType<typeof useTextoDaConversa>;
  aoEnviar: () => void;
  enviando: boolean;
  /** O nome do campo para o leitor de tela ("Escrever para …"). */
  rotulo: string;
  exemplo: string;
  /** O nome do botão quando a mensagem sai por outro lugar ("Enviar pelo iFood"); à vista, sempre "Enviar". */
  enviarPor?: string;
  prontas: string[];
  copiloto?: Copiloto;
  foto?: ReactNode;
  onPaste?: (e: React.ClipboardEvent) => void;
  /** Quanto já foi usado do limite do canal (letras ou bytes). */
  limite?: { usado: number; max: number };
  maxLength?: number;
  descritoPor?: string;
  linhas?: ReactNode;
  /** Por que a mensagem não foi: some quando a pessoa volta a escrever. */
  aviso?: string;
  aoTirarAviso?: () => void;
}) {
  const { texto, campo, mudar, inserir } = escrita;

  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    const ajustar = () => {
      if (!el.offsetWidth) return; // escondido no estreito: sem largura, a altura sairia errada
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, ALTURA_MAX)}px`;
      el.style.overflowY = el.scrollHeight > ALTURA_MAX ? 'auto' : 'hidden';
    };
    ajustar();
    // A largura que muda (janela, gaveta) quebra o texto em outras linhas.
    let largura = el.offsetWidth;
    const olho = new ResizeObserver(() => {
      if (el.offsetWidth === largura) return;
      largura = el.offsetWidth;
      ajustar();
    });
    olho.observe(el);
    return () => olho.disconnect();
  }, [texto, campo]);

  const semAviso = (fazer: () => void) => {
    if (aviso) aoTirarAviso?.();
    fazer();
  };
  const contando = !!limite && limite.usado >= limite.max * PERTO_DO_LIMITE;

  return (
    <form
      data-escrever=""
      className="flex-none space-y-2 border-t border-border bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5"
      onSubmit={(e) => {
        e.preventDefault();
        // Enviou pelo teclado com o foco no botão: ele desliga com o campo vazio, e o foco se perderia.
        const focado = document.activeElement;
        if (focado instanceof HTMLButtonElement && focado.type === 'submit') campo.current?.focus({ preventScroll: true });
        aoEnviar();
      }}
    >
      {linhas}
      {copiloto?.pedindo && <LinhaDaConversa role="status">Escrevendo a sugestão…</LinhaDaConversa>}
      {copiloto?.jaSugeriu && !copiloto.pedindo && !copiloto.erro && texto.trim() && (
        <LinhaDaConversa>Sugestão do copiloto: confira e mude o que quiser antes de enviar.</LinhaDaConversa>
      )}
      {copiloto?.erro && (
        <LinhaDaConversa tom="erro" role="alert">
          {copiloto.erro}
        </LinhaDaConversa>
      )}
      {aviso && (
        <LinhaDaConversa tom="erro" role="alert">
          {aviso}
        </LinhaDaConversa>
      )}
      <div className="flex min-w-0 items-end gap-2">
        <div className="flex min-w-0 flex-1 items-end rounded-xl border border-input bg-card p-0.5 has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring">
          <RespostasRapidas prontas={prontas} copiloto={copiloto} aoEscolher={(t) => semAviso(() => inserir(t, true))} />
          {foto}
          <textarea
            ref={campo}
            value={texto}
            onChange={(e) => semAviso(() => mudar(e.target.value))}
            onPaste={onPaste}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || soToque()) return;
              e.preventDefault();
              aoEnviar();
            }}
            rows={1}
            maxLength={maxLength}
            aria-label={rotulo}
            aria-describedby={descritoPor}
            placeholder={exemplo}
            className="block min-h-11 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-base leading-6 outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-secondary-foreground"
          />
          <Emojis aoEscolher={(e) => semAviso(() => inserir(e))} />
        </div>
        <Button
          type="submit"
          disabled={enviando || !texto.trim()}
          aria-label={enviarPor}
          aria-busy={enviando}
          title={enviarPor}
          // O toque no botão não tira o foco do campo: no celular, o teclado fecharia a cada mensagem.
          onMouseDown={(e) => e.preventDefault()}
          className="h-[50px] w-[50px] flex-none rounded-xl px-0 text-base font-semibold sm:w-auto sm:min-w-[6.25rem] sm:px-4"
        >
          <span className="hidden sm:inline">Enviar</span>
          {enviando ? <LoaderCircle className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" /> : <SendHorizontal className="h-5 w-5" aria-hidden="true" />}
        </Button>
      </div>
      {contando && limite && (
        <p className={`text-right font-mono text-xs ${limite.usado > limite.max ? 'font-semibold text-destructive' : 'text-secondary-foreground'}`}>
          {limite.usado}/{limite.max}
        </p>
      )}
    </form>
  );
}
