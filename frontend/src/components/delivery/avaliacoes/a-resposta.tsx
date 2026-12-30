'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AREA_DE_TEXTO, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { letrasDe, NOME_DO_LUGAR, type AvaliacaoAberta, type Conferida, type FaltaDoTexto } from '@/lib/avaliacoes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';

// A RESPOSTA QUE A PESSOA LÊ E MUDA ANTES DE PUBLICAR. Quem diz se o texto pode ir ao ar é o servidor, com a mesma conferência que ele faz de
// novo na hora de publicar: nome, telefone, link, valor, oferta e tamanho. A tela pergunta quando a pessoa para de digitar.

const ESPERA_MS = 700;
/** Mais que isto nem é resposta: a porta recusa. */
const LETRAS_QUE_CABEM = 2000;

export type Parecer = { tipo: 'esperando' } | { tipo: 'pronto'; de: string; r: Conferida } | { tipo: 'falhou'; de: string; msg: string };

/** O texto, o que o servidor disse dele, e se já dá para publicar. */
export function useResposta(a: AvaliacaoAberta) {
  const pronto = a.proposta?.texto ?? '';
  const [texto, setTexto] = useState(pronto);
  /** O que a pessoa digitou. Vazio: o campo é do texto pronto. */
  const digitado = useRef('');
  const [parecer, setParecer] = useState<Parecer>({ tipo: 'esperando' });
  const ler = useRef(soAMaisNova()).current;
  const [vez, setVez] = useState(0);
  // O texto pronto que chega depois só entra se a pessoa não escreveu o dela.
  useEffect(() => {
    if (!digitado.current.trim()) setTexto(pronto);
  }, [pronto]);

  const vai = texto.trim();
  const pede = a.sit === 'responder' && a.podePublicar && !!vai;
  useEffect(() => {
    ler.invalidar();
    setParecer({ tipo: 'esperando' });
    if (!pede) return;
    const relogio = setTimeout(
      () =>
        void ler(
          () => apiAvaliacoes.conferir(a.id, vai),
          (r) => setParecer({ tipo: 'pronto', de: vai, r }),
          (e) => setParecer({ tipo: 'falhou', de: vai, msg: handleApiError(e, 'Não consegui conferir o texto agora.') }),
        ),
      ESPERA_MS,
    );
    return () => clearTimeout(relogio);
  }, [ler, a.id, vai, pede, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const mudar = useCallback((t: string) => {
    digitado.current = t;
    setTexto(t);
  }, []);
  /** O servidor recusou na hora de publicar: a frase dele fica embaixo do texto. */
  const recusar = useCallback(
    (diz: string) => {
      ler.invalidar();
      setParecer({ tipo: 'pronto', de: vai, r: { ok: false, letras: letrasDe(vai), diz } });
    },
    [ler, vai],
  );
  return { texto, vai, mudar, parecer, recusar, conferirDeNovo: () => setVez((v) => v + 1), pode: pede && parecer.tipo === 'pronto' && parecer.r.ok };
}
export type RespostaEscrita = ReturnType<typeof useResposta>;

const SEM_TEXTO: Readonly<Record<Exclude<FaltaDoTexto, 'delicada'>, string>> = {
  sem_ia: 'A empresa ainda não tem IA ligada. Escreva a resposta aqui mesmo.',
  escrevendo: 'Ainda não escrevi esta. Peça agora, ou escreva aqui mesmo.',
  nao_deu: 'Não consegui escrever esta. Peça de novo, ou escreva aqui mesmo.',
};

export function CampoDaResposta({ a, e, aoEscrever }: { a: AvaliacaoAberta; e: RespostaEscrita; aoEscrever: (a: AvaliacaoAberta) => void }) {
  const id = useId();
  const [escrevendo, setEscrevendo] = useState(false);
  const [erro, setErro] = useState('');
  const falta = a.proposta?.falta;
  const max = a.letras?.max;

  async function pedirTexto() {
    if (escrevendo) return;
    setEscrevendo(true);
    setErro('');
    try {
      aoEscrever(await apiAvaliacoes.escrever(a.id));
    } catch (x) {
      setErro(handleApiError(x, 'Não consegui escrever agora. Escreva a resposta aqui mesmo.'));
    } finally {
      setEscrevendo(false);
    }
  }

  const letras = letrasDe(e.texto);
  const recusado = e.parecer.tipo === 'pronto' && !e.parecer.r.ok;
  const nota = !e.vai
    ? max
      ? `Até ${max} letras. Sem nome, telefone, link, valor nem oferta.`
      : 'Sem nome, telefone, link, valor nem oferta.'
    : e.parecer.tipo === 'pronto'
      ? e.parecer.r.diz
      : e.parecer.tipo === 'falhou'
        ? e.parecer.msg
        : `${letras}${max ? ` de ${max}` : ''} letras. Conferindo…`;

  return (
    <Secao titulo="A resposta">
      {falta && falta !== 'delicada' && (
        <Faixa tom="info">
          <span className="block">{SEM_TEXTO[falta]}</span>
          {falta !== 'sem_ia' && (
            <Button type="button" size="sm" variant="outline" className="mt-2 h-auto min-h-10 whitespace-normal" disabled={escrevendo || !!e.vai} onClick={() => void pedirTexto()}>
              {escrevendo ? 'Escrevendo…' : 'Escrever para mim'}
            </Button>
          )}
        </Faixa>
      )}
      {erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
          {erro}
        </p>
      )}
      <div className="space-y-1">
        <Label htmlFor={`${id}-texto`}>{a.proposta?.texto ? 'Pode mudar antes de publicar' : 'O que a loja responde'}</Label>
        <textarea
          id={`${id}-texto`}
          rows={6}
          maxLength={LETRAS_QUE_CABEM}
          className={AREA_DE_TEXTO}
          value={e.texto}
          onChange={(x) => e.mudar(x.target.value)}
          aria-describedby={`${id}-nota`}
          aria-invalid={recusado || undefined}
        />
        <p id={`${id}-nota`} role="status" className={cn('break-words text-sm', recusado ? 'font-semibold text-destructive' : texto2)} data-parecer={e.parecer.tipo}>
          {nota}
        </p>
        {e.parecer.tipo === 'falhou' && (
          <Button type="button" size="sm" variant="outline" onClick={e.conferirDeNovo}>
            Conferir de novo
          </Button>
        )}
      </div>
      <p className={`break-words text-sm ${texto2}`}>É pública: todo mundo que abre a loja no {NOME_DO_LUGAR[a.lugar]} lê.</p>
    </Secao>
  );
}

/** O erro que traz a avaliação de agora: alguém a mudou, ou ela já não espera resposta. */
export const deAgora = (e: ApiError): AvaliacaoAberta | null => {
  const a = (e.details as { avaliacao?: AvaliacaoAberta } | undefined)?.avaliacao;
  return (e.code === 'AVALIACAO_MUDOU' || e.code === 'NAO_ESPERA_RESPOSTA') && a?.id ? a : null;
};
