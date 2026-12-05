'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { guardarCopiaDaAbertura, lerCopiaDaAbertura, soAsEscolhas, type AberturaDoKds, type AberturaEscolhida } from '@/lib/abertura-do-kds';

/**
 * COMO ESTA TELA ABRE (mig 547; pedido do dono, 02/12/2026): aplica na tela do KDS a configuração feita em Configurações ›
 * Produção & KDS › Telas de KDS.
 *
 * • `chave` = qual KDS esta tela é: o escolhido em "Este aparelho opera" (quem está logado) ou 'aparelho' (o KDS físico,
 *   que sabe quem é pelo token). Sem KDS escolhido = nada a aplicar (a tela é "todos os KDS da loja").
 * • `doServidor` = o que o servidor mandou (a lista das telas ou a fila do aparelho); `undefined` = ainda não respondeu.
 *   Enquanto não responde, vale a CÓPIA guardada no aparelho (a tela que abre sem rede já abre configurada).
 * • Aplica uma vez por configuração (pela data em que foi salva): reler a lista não desfaz o que a cozinha mudou com a
 *   senha do gerente. Configuração NOVA (o presidente salvou com a tela ligada) aplica na hora, avisa e trava de novo.
 * • `liberado` = um gerente ou o presidente liberou com a senha: as opções se mudam até fechar a tela.
 */
export function useAberturaDoKds({
  chave,
  doServidor,
  aplicar,
  avisar,
}: {
  chave: string | null;
  doServidor: AberturaDoKds | null | undefined;
  aplicar: (a: AberturaEscolhida) => void;
  avisar: (texto: string) => void;
}) {
  const [abertura, setAbertura] = useState<AberturaDoKds | null>(null);
  const [liberado, setLiberado] = useState<string | null>(null);
  // A última aplicada (`chave|em`) e de qual chave o servidor já respondeu nesta sessão (a 1ª resposta é a da abertura,
  // sem aviso; as seguintes são mudanças feitas com a tela ligada).
  const aplicada = useRef<string | null>(null);
  const servidorRespondeu = useRef<string | null>(null);
  const aplicarRef = useRef(aplicar);
  aplicarRef.current = aplicar;
  const avisarRef = useRef(avisar);
  avisarRef.current = avisar;
  // O objeto do servidor muda de identidade a cada leitura: o efeito depende do CONTEÚDO.
  const conteudo = doServidor === undefined ? 'nao-respondeu' : JSON.stringify(doServidor);

  const usar = useCallback((k: string, a: AberturaDoKds) => {
    aplicada.current = `${k}|${a.em}`;
    setAbertura(a);
    setLiberado(null);
    aplicarRef.current(soAsEscolhas(a));
  }, []);

  useEffect(() => {
    if (!chave) {
      aplicada.current = null;
      servidorRespondeu.current = null;
      setAbertura(null);
      setLiberado(null);
      return;
    }
    if (doServidor === undefined) {
      // O servidor ainda não respondeu: a cópia do aparelho (se houver e se ainda não aplicada).
      const copia = lerCopiaDaAbertura(chave);
      if (copia && aplicada.current !== `${chave}|${copia.em}`) usar(chave, copia);
      return;
    }
    const jaRespondeu = servidorRespondeu.current === chave;
    servidorRespondeu.current = chave;
    guardarCopiaDaAbertura(chave, doServidor);
    if (!doServidor) {
      // Sem configuração (ou o presidente devolveu ao aparelho): destrava; o que está na tela fica como está.
      if (jaRespondeu && aplicada.current?.startsWith(`${chave}|`) && aplicada.current !== `${chave}|`)
        avisarRef.current('Esta tela voltou a abrir como o aparelho escolher.');
      aplicada.current = `${chave}|`;
      setAbertura(null);
      setLiberado(null);
      return;
    }
    if (aplicada.current === `${chave}|${doServidor.em}`) {
      setAbertura(doServidor);
      return;
    }
    usar(chave, doServidor);
    if (jaRespondeu) avisarRef.current(`Configuração desta tela atualizada${doServidor.por ? ` por ${doServidor.por}` : ''}.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, conteudo, usar]);

  /** "Voltar ao configurado": aplica de novo a configuração (a liberação continua até fechar a tela). */
  const voltarAoConfigurado = useCallback(() => {
    if (abertura) aplicarRef.current(soAsEscolhas(abertura));
  }, [abertura]);

  return { abertura, liberado, liberar: setLiberado, voltarAoConfigurado };
}
