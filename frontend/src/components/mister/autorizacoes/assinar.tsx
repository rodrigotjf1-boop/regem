'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiAutorizacoes } from '@/lib/api-autorizacoes';
import { DIAS_QUE_VALE, consultaDaFrase, fraseQueMudou, limiteEscrito, rotuloDoLimite, tituloDeAssinar, type Escolha, type FraseParaAssinar } from '@/lib/autorizacoes';
import { emReais } from '@/lib/conciliacao';
import { uuid } from '@/lib/uuid';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { SkeletonList } from '@/components/ui/skeleton';
import { AFrase, Dica, Escolher, Quadro, useDecisao } from './pecas';

// ASSINAR COM O PIN: dar uma, mudar o limite, renovar ou fazer valer de novo. A frase vem do servidor, e o PIN assina a impressão DELA: se
// alguma coisa mudar no meio, o servidor devolve a frase nova e a pessoa lê de novo antes de digitar.

/** A frase da escolha de agora. A da escolha de antes nunca aparece no lugar dela. */
export function useFrase(e: Escolha) {
  const chave = consultaDaFrase(e);
  const [lida, setLida] = useState<{ chave: string; v: FraseParaAssinar | null; erro: string } | null>(null);
  const qual = useRef(e);
  qual.current = e;
  const emVoo = useRef<{ chave: string; promessa: Promise<FraseParaAssinar> } | null>(null);

  /** Quem pede junto recebe a mesma leitura: a frase e a página do PIN vêm na mesma resposta. */
  const pedir = useCallback((): Promise<FraseParaAssinar> => {
    if (emVoo.current?.chave === chave) return emVoo.current.promessa;
    const minha = { chave, promessa: apiAutorizacoes.frase(qual.current) };
    emVoo.current = minha;
    const guardar = (v: FraseParaAssinar | null, erro: string) => {
      if (emVoo.current === minha) emVoo.current = null;
      if (consultaDaFrase(qual.current) === chave) setLida({ chave, v, erro });
    };
    minha.promessa.then(
      (v) => guardar(v, ''),
      (x) => guardar(null, handleApiError(x, 'Não consegui montar a frase agora.')),
    );
    return minha.promessa;
  }, [chave]);
  useEffect(() => {
    // A falha já fica em `erro`.
    pedir().catch(() => undefined);
  }, [pedir]);

  const deAgora = lida?.chave === chave ? lida : null;
  return { frase: deAgora?.v ?? null, erro: deAgora?.erro ?? '', pedir, trocar: (v: FraseParaAssinar) => setLida({ chave, v, erro: '' }) };
}

export type OQueAssinar = {
  escolha: Escolha;
  /** Só em "Mudar o limite". */
  limites?: { opcoes: readonly number[]; emReais?: true; por: string; valores: readonly number[] };
  /** A que está valendo acaba quando: "no sábado, 22/05". */
  acabaA?: string;
};

export function Assinar({ q, aoFeito, aoReler, aoFechar, voltarPara }: {
  q: OQueAssinar;
  aoFeito: (texto: string, id: string) => void;
  aoReler: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const id = useId();
  const [escolha, setEscolha] = useState<Escolha>(q.escolha);
  const [mudou, setMudou] = useState(false);
  const f = useFrase(escolha);
  const p = usePin(async () => (await f.pedir()).pin);
  const d = useDecisao({ p, aoReler });
  const { frase } = f;
  const tentativa = useRef({ de: '', id: '' });

  const assinar = () => {
    if (!frase || !p.completo) return;
    // Repetida sem resposta, é a mesma tentativa; com outra frase, é outra.
    if (tentativa.current.de !== frase.marca) tentativa.current = { de: frase.marca, id: uuid() };
    const { pin } = p;
    setMudou(false);
    void d.mandar(
      () => apiAutorizacoes.assinar(escolha, { id: tentativa.current.id, marca: frase.marca, pin }),
      (r) => aoFeito(r.texto, r.id),
      'Não consegui assinar agora.',
      (e) => {
        const nova = e.code === 'FRASE_MUDOU' ? fraseQueMudou(e.details) : null;
        if (!nova) return false;
        f.trocar({ ...frase, ...nova });
        setMudou(true);
        return true;
      },
    );
  };

  const { acao } = q.escolha;
  const opcoes = q.limites?.opcoes ?? [];
  return (
    <Quadro titulo={tituloDeAssinar(acao, opcoes.length)} botao="Assinar" pronto={!!frase && p.completo} d={d} p={p} aoFechar={aoFechar} aoMandar={assinar} voltarPara={voltarPara}>
      {escolha.acao === 'mudar' && (
        <>
          {opcoes.length > 1 && (
            <Escolher
              id={`${id}-limite`}
              rotulo={rotuloDoLimite(q.limites!.por, q.limites!.emReais)}
              valor={escolha.limite}
              opcoes={opcoes.map((n) => ({ v: n, rotulo: `Até ${limiteEscrito(n, q.limites!.emReais)}` }))}
              aoMudar={(limite) => setEscolha({ ...escolha, limite })}
            />
          )}
          {escolha.valor !== undefined && (
            <Escolher id={`${id}-valor`} rotulo="Até quanto cada um" valor={escolha.valor} opcoes={q.limites!.valores.map((v) => ({ v, rotulo: emReais(v) }))} aoMudar={(valor) => setEscolha({ ...escolha, valor })} />
          )}
          <Escolher id={`${id}-dias`} rotulo="Por quantos dias vale" valor={escolha.dias} opcoes={DIAS_QUE_VALE.map((n) => ({ v: n, rotulo: `${n} dias` }))} aoMudar={(dias) => setEscolha({ ...escolha, dias })} />
        </>
      )}
      {mudou && (
        <Faixa tom="aviso" titulo="A frase mudou enquanto você lia." aoVivo>
          Leia a nova. Se for o que você quer, digite o PIN de novo.
        </Faixa>
      )}
      {f.erro ? (
        <Falhou msg={f.erro} tentar={p.abrir} />
      ) : !frase ? (
        <SkeletonList rows={2} />
      ) : (
        <>
          <AFrase frase={frase.frase} fica={frase.fica} />
          <Dica>
            {acao === 'renovar' && q.acabaA
              ? `A de agora acaba ${q.acabaA}. A nova vale por ${frase.dias} dias, a partir de hoje.`
              : acao === 'mudar'
                ? 'Mudou o limite, mudou a frase. Por isso ele pede o PIN.'
                : acao === 'voltar'
                  ? `É uma autorização nova, por ${frase.dias} dias, a partir de hoje.`
                  : frase.acaba}
          </Dica>
        </>
      )}
      {/* O erro da frase já diz o que não deu, com o "Tentar de novo". */}
      {!f.erro && <BlocoDoPin p={p} id={`${id}-pin`} oQue="Assinar uma autorização" aoConfirmar={assinar} />}
    </Quadro>
  );
}
