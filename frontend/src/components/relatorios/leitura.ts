'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';

// LEITURA POR PARTE — cada bloco de um relatório lê, espera e falha sozinho: o que veio aparece;
// o que não veio diz que não veio, com "Tentar de novo". Falha nunca vira "sem vendas".
// ATUALIZAR que falha de passagem (REL-R1-18, V37): a parte fica com os números da última leitura boa da MESMA chave e
// avisa que não conseguiu atualizar — não volta para "sem dados". Outra chave (período, loja) ou uma recusa (403, 404…)
// esquecem a leitura anterior.

export type Leitura<T> = {
  /** O que o servidor devolveu para o período atual (nulo enquanto não chega). */
  dados: T | null;
  /** Motivo da falha ('' = sem falha). Só quando não há leitura boa desta chave para mostrar. */
  erro: string;
  /** O servidor recusou por permissão (403): não é falha, é "sem acesso". */
  semAcesso: boolean;
  carregando: boolean;
  /**
   * A ATUALIZAÇÃO desta mesma chave falhou de passagem (rede, 5xx, 408, 429): `dados` são os da última leitura boa e
   * aqui vai o motivo, para a tela avisar "não foi possível atualizar" ('' = sem falha).
   */
  falhaAoAtualizar: string;
  recarregar: () => void;
};

/** A tela acompanha as leituras para dizer "carregando…" e "atualizado às". */
export type Acompanhar = { comecou: () => void; terminou: (deuCerto: boolean) => void };

type Estado<T> = { chave: string; dados: T | null; erro: string; semAcesso: boolean; carregando: boolean; falhaAoAtualizar: string };

/**
 * A falha é de PASSAGEM (vale guardar a última leitura boa) ou é uma RECUSA (o que estava na tela deixa de valer)? Rede
 * (status 0), 408, 429 e 5xx passam; 4xx é recusa — 403 = perdeu o acesso, 404 = o recorte não existe mais (V37, ERR-1307).
 */
export function falhaDePassagem(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  return e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;
}

/**
 * `chave` identifica o que está sendo pedido (o período): mudou, lê de novo e esquece o anterior.
 * `ligada` = false espera (a aba ainda não foi aberta). `versao` muda quando se pede "Atualizar":
 * lê de novo mantendo na tela o que já havia — e, se a leitura falhar de passagem, continua mostrando.
 */
export function useLeitura<T>(buscar: () => Promise<T>, chave: string, ligada = true, versao = 0, acompanhar?: Acompanhar): Leitura<T> {
  const [estado, setEstado] = useState<Estado<T>>({ chave: '', dados: null, erro: '', semAcesso: false, carregando: false, falhaAoAtualizar: '' });
  const fn = useRef(buscar);
  fn.current = buscar;
  const quem = useRef(acompanhar);
  quem.current = acompanhar;
  const vez = useRef(0);
  const lida = useRef({ chave: '', versao: -1 });

  const ler = useCallback(async (k: string) => {
    const minha = ++vez.current;
    // A mesma chave guarda os números e o aviso até a resposta (o botão do aviso diz "Tentando…"); outra chave, nada.
    setEstado((a) => ({
      chave: k,
      dados: a.chave === k ? a.dados : null,
      erro: '',
      semAcesso: false,
      carregando: true,
      falhaAoAtualizar: a.chave === k ? a.falhaAoAtualizar : '',
    }));
    quem.current?.comecou();
    try {
      const dados = await fn.current();
      quem.current?.terminou(true);
      if (minha === vez.current) setEstado({ chave: k, dados, erro: '', semAcesso: false, carregando: false, falhaAoAtualizar: '' });
    } catch (e) {
      quem.current?.terminou(false);
      if (minha !== vez.current) return;
      const semAcesso = e instanceof ApiError && e.status === 403;
      const motivo = semAcesso ? '' : e instanceof Error && e.message ? e.message : 'Tente de novo em instantes.';
      const guarda = !semAcesso && falhaDePassagem(e);
      setEstado((a) =>
        guarda && a.chave === k && a.dados !== null
          ? { chave: k, dados: a.dados, erro: '', semAcesso: false, carregando: false, falhaAoAtualizar: motivo }
          : { chave: k, dados: null, semAcesso, carregando: false, erro: motivo, falhaAoAtualizar: '' },
      );
    }
  }, []);

  useEffect(() => {
    if (!ligada || !chave) return;
    if (lida.current.chave === chave && lida.current.versao === versao) return;
    lida.current = { chave, versao };
    void ler(chave);
  }, [ligada, chave, versao, ler]);

  const atual = estado.chave === chave;
  return {
    dados: atual ? estado.dados : null,
    erro: atual ? estado.erro : '',
    semAcesso: atual && estado.semAcesso,
    carregando: atual && estado.carregando,
    falhaAoAtualizar: atual ? estado.falhaAoAtualizar : '',
    recarregar: () => { if (chave) void ler(chave); },
  };
}
