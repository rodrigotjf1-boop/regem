'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from '@/lib/toast';

/**
 * O texto que a pessoa está escrevendo no caso: começa pelo que ela já tinha começado (a tela guarda por caso), avisa a tela a cada mudança e recebe
 * o rascunho de outro bloco ("Não dá: responder ao cliente"). Nada daqui é enviado sozinho.
 */
export function useTextoDaConversa({
  textoGuardado,
  aoMudarTexto,
  rascunho,
  max,
}: {
  textoGuardado?: string;
  aoMudarTexto?: (texto: string) => void;
  rascunho?: { texto: string; n: number } | null;
  /** O emoji ou a resposta pronta que passaria do limite do campo não entra (o `maxLength` só segura o que é digitado). */
  max?: number;
}) {
  const [texto, setTexto] = useState(textoGuardado ?? '');
  const campo = useRef<HTMLTextAreaElement>(null);
  // O texto de agora para quem volta de uma espera (o envio): o do render em que ela começou já pode ser outro.
  const agora = useRef(texto);
  const avisar = useRef(aoMudarTexto);
  avisar.current = aoMudarTexto;

  function mudar(t: string) {
    agora.current = t;
    setTexto(t);
    avisar.current?.(t);
  }

  /** O texto inteiro trocado (a sugestão, o rascunho), com o cursor no fim. */
  function trocar(t: string) {
    mudar(t);
    porOCursor(t.length);
  }

  /** Entra onde está o cursor, sem apagar o que a pessoa já escreveu. */
  function inserir(trecho: string, separado = false) {
    const de = campo.current?.selectionStart ?? agora.current.length;
    const ate = campo.current?.selectionEnd ?? de;
    const antes = agora.current.slice(0, de);
    const espaco = separado && antes && !/\s$/.test(antes) ? ' ' : '';
    const novo = `${antes}${espaco}${trecho}${agora.current.slice(ate)}`;
    if (max && novo.length > max) {
      toast.info(`Não coube: o limite deste canal é de ${max} letras. Apague um pouco e tente de novo.`);
      return porOCursor(de);
    }
    mudar(novo);
    porOCursor(de + espaco.length + trecho.length);
  }

  function porOCursor(posicao: number) {
    // Depois do render: antes dele o campo ainda tem o texto de antes.
    requestAnimationFrame(() => {
      campo.current?.focus({ preventScroll: true });
      campo.current?.setSelectionRange(posicao, posicao);
    });
  }

  /** A mensagem saiu: limpa o campo, menos o que a pessoa já começou a escrever enquanto ela saía. */
  function saiu(enviado: string) {
    if (agora.current.trim() === enviado) mudar('');
  }

  /** A mensagem não saiu e o campo já estava limpo: ela volta, antes do que foi escrito depois. */
  function voltou(enviado: string) {
    mudar(agora.current.trim() ? `${enviado}\n${agora.current}` : enviado);
  }

  // Só o rascunho que chegou DEPOIS de abrir esta conversa.
  const aplicado = useRef(rascunho?.n ?? 0);
  useEffect(() => {
    if (!rascunho || rascunho.n === aplicado.current) return;
    aplicado.current = rascunho.n;
    trocar(rascunho.texto);
    campo.current?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rascunho]);

  return { texto, campo, mudar, trocar, inserir, saiu, voltou };
}
