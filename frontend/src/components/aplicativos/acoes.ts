'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAplicativos } from '@/lib/api-aplicativos';
import { PEDE_RELER, proximaPergunta, type Quadro, type Resposta, type Resultado } from '@/lib/lojas-nos-aplicativos';
import { toast } from '@/lib/toast';
import type { PinAberto } from '@/components/financeiro/contas/pin';

// O QUE TODA AÇÃO DAQUI TEM EM COMUM: a resposta vira o quadro novo e a frase, e enquanto o aplicativo não responde a tela pergunta de novo,
// sem pedir outra vez. "Feito" só aparece quando o aplicativo confirmou: quem diz é o servidor.

const semResposta = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;
const pedeReler = (e: unknown): boolean => e instanceof ApiError && !!e.code && PEDE_RELER.has(e.code);

/** A linha que sai da lista logo depois de uma frase daqui já foi explicada por ela. */
const EXPLICA_POR_MS = 3_000;

type Esperando = { ids: string[]; desde: number };

/** `aoQuadro`: o que o servidor já devolveu. `aoReler`: lê a tela de novo. */
export function useAcoes({ aoQuadro, aoReler }: { aoQuadro: (q: Quadro) => void; aoReler: () => void }) {
  const [ocupadas, setOcupadas] = useState<ReadonlySet<string>>(new Set());
  const emCurso = useRef(new Set<string>());
  const viva = useRef(true);
  const fila = useRef<Esperando[]>([]);
  const relogio = useRef<ReturnType<typeof setTimeout> | null>(null);
  const falei = useRef(0);
  const fora = useRef({ aoQuadro, aoReler });
  fora.current = { aoQuadro, aoReler };

  useEffect(() => {
    viva.current = true;
    return () => {
      viva.current = false;
      if (relogio.current) clearTimeout(relogio.current);
      relogio.current = null;
      fila.current = [];
    };
  }, []);

  const dizer = useCallback(({ como, frase }: Resultado) => {
    falei.current = Date.now();
    if (como === 'feito') toast.success(frase, 6000);
    else if (como === 'nao_deu') toast.error(frase, 9000);
    else toast.info(frase, 6000);
  }, []);
  const acabouDeFalar = useCallback(() => Date.now() - falei.current < EXPLICA_POR_MS, []);

  const perguntar = useCallback(() => {
    if (relogio.current || !viva.current) return;
    const vez = fila.current.shift();
    if (!vez) return;
    const espera = proximaPergunta(Date.now() - vez.desde);
    if (espera === null) {
      toast.info('O aplicativo ainda não respondeu. A lista mostra quando ele responder.', 8000);
      return perguntar();
    }
    relogio.current = setTimeout(async () => {
      try {
        const r = await apiAplicativos.acompanhar(vez.ids);
        if (!viva.current) return;
        if (r.resultado.como === 'indo') fila.current.push({ ...vez, ids: r.resultado.acompanhar.length ? r.resultado.acompanhar : vez.ids });
        else {
          dizer(r.resultado);
          if (r.quadro) fora.current.aoQuadro(r.quadro);
          else fora.current.aoReler();
        }
      } catch (e) {
        if (!viva.current) return;
        // Uma pergunta que se perdeu não é uma resposta. A linha que saiu da lista é: a releitura mostra como ficou.
        if (semResposta(e) || (e instanceof ApiError && e.status === 429)) fila.current.push(vez);
        else fora.current.aoReler();
      } finally {
        relogio.current = null;
        perguntar();
      }
    }, espera);
  }, [dizer]);

  const receber = useCallback(
    (r: Resposta): Resultado['como'] => {
      dizer(r.resultado);
      if (r.quadro) fora.current.aoQuadro(r.quadro);
      else fora.current.aoReler();
      if (r.resultado.como === 'indo' && r.resultado.acompanhar.length) {
        fila.current.push({ ids: r.resultado.acompanhar, desde: Date.now() });
        perguntar();
      }
      return r.resultado.como;
    },
    [dizer, perguntar],
  );

  /** Sem diálogo: a falha também vira aviso. Nulo: não se sabe, ou o servidor recusou. */
  const mandar = useCallback(
    async (chave: string, chamar: () => Promise<Resposta>): Promise<Resultado['como'] | null> => {
      if (emCurso.current.has(chave)) return null;
      emCurso.current.add(chave);
      setOcupadas(new Set(emCurso.current));
      try {
        return receber(await chamar());
      } catch (e) {
        toast.error(semResposta(e) ? 'Não consegui falar com o Regem. Se o pedido chegou, a lista mostra.' : handleApiError(e, 'Não deu certo agora. Tente de novo.'), 9000);
        if (semResposta(e) || pedeReler(e)) fora.current.aoReler();
        return null;
      } finally {
        emCurso.current.delete(chave);
        if (viva.current) setOcupadas(new Set(emCurso.current));
      }
    },
    [receber],
  );

  const reler = useCallback(() => fora.current.aoReler(), []);
  return useMemo(() => ({ ocupada: (chave: string) => ocupadas.has(chave), mandar, receber, reler, acabouDeFalar }), [ocupadas, mandar, receber, reler, acabouDeFalar]);
}
export type Acoes = ReturnType<typeof useAcoes>;

/** O envio de um diálogo: a recusa aparece nele, e o que mudou no meio fecha e lê de novo. O PIN se apaga depois de cada tentativa. */
export function useEnvioDoDialogo({ acoes, p, aoFechar }: { acoes: Pick<Acoes, 'receber' | 'reler'>; p?: PinAberto; aoFechar: (como: Resultado['como'] | null) => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async (chamar: () => Promise<Resposta>) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      aoFechar(acoes.receber(await chamar()));
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (pedeReler(e)) {
        toast.error(handleApiError(e, 'Mudou enquanto você olhava. Confira de novo.'), 9000);
        acoes.reler();
        aoFechar(null);
        return;
      }
      if (semResposta(e)) acoes.reler();
      setErro(semResposta(e) ? `Não consegui falar com o Regem. ${p ? 'Digite o PIN e toque' : 'Toque'} de novo: o que já foi feito não se repete.` : handleApiError(e, 'Não deu certo agora. Tente de novo.'));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, setErro, mandar };
}
