'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import type { Orgao } from '@/lib/fiscalizacao';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { semResposta } from './pecas';

// O COMEÇO DA VISITA (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"): o toque em quem veio já abre a tela, e a visita se anota por trás. É ela
// que faz o aviso ao presidente sair: sem internet, a tela diz para ligar e continua tentando, com a mesma chave, para não anotar a mesma visita duas vezes.

/** `nova`: a pessoa acabou de tocar em quem veio. `aberta`: ela volta a uma visita que ainda não acabou. */
export type Inicio = { tipo: 'nova'; chave: string; orgao: Orgao; lojaId: string | null } | { tipo: 'aberta'; id: string };

const DE_NOVO_MS = 15_000;
type Falha = { texto: string; semInternet: boolean };

export function useComeco(inicio: Inicio, aoComecar: (id: string) => void) {
  const [falha, setFalha] = useState<Falha | null>(null);
  const [tentando, setTentando] = useState(false);
  const vezes = useRef(0);
  const comecou = useRef(aoComecar);
  comecou.current = aoComecar;
  const comecar = useCallback(async () => {
    if (inicio.tipo !== 'nova') return;
    const vez = ++vezes.current;
    setTentando(true);
    try {
      const r = await apiFiscal.comecar({ chave: inicio.chave, orgao: inicio.orgao, lojaId: inicio.lojaId ?? undefined });
      setFalha(null);
      // Na segunda tentativa, a que já estava é a desta tela mesma, que o servidor anotou sem conseguir responder.
      if (r.jaEstava && vez === 1) toast.info('Já havia uma visita deste órgão aberta. É esta.');
      comecou.current(r.id);
    } catch (e) {
      const semInternet = semResposta(e);
      setFalha({ texto: semInternet ? 'Não tive resposta do Regem.' : handleApiError(e), semInternet });
    } finally {
      setTentando(false);
    }
  }, [inicio]);
  useEffect(() => {
    if (!vezes.current) void comecar();
  }, [comecar]);
  const insistir = !!falha?.semInternet;
  useEffect(() => (insistir ? lerComAbaVisivel(() => void comecar(), DE_NOVO_MS) : undefined), [insistir, comecar]);
  return { falha, tentando, comecar };
}

/** Enquanto a visita não está anotada: o presidente ainda não sabe, e a tela não deixa ninguém achar que sabe. */
export function OComeco({ comeco: { falha, tentando, comecar }, presidente }: { comeco: ReturnType<typeof useComeco>; presidente: boolean }) {
  if (!falha)
    return (
      <Faixa tom="info" titulo="Estou anotando a visita" aoVivo>
        Fique com o fiscal.
      </Faixa>
    );
  const oQueFazer = [falha.texto, presidente ? '' : 'Ligue para o presidente agora e diga quem veio.', falha.semInternet ? 'Eu continuo tentando.' : ''];
  return (
    <Faixa tom="critico" titulo="A visita não foi anotada" aoVivo>
      <span className="block">{oQueFazer.filter(Boolean).join(' ')}</span>
      <Button type="button" size="sm" variant="outline" className={`mt-2 ${BOTAO_DO_PE}`} disabled={tentando} onClick={() => void comecar()}>
        {tentando ? 'Um instante…' : 'Tentar de novo'}
      </Button>
    </Faixa>
  );
}
