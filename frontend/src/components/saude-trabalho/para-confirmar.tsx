'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { Confirmou, ItemParaConfirmar } from '@/lib/saude-trabalho';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';

// O QUE A PRÓPRIA PESSOA CONFIRMA (SST-7): que leu o texto do extintor, que fez um treino, que recebeu um equipamento. A mesma lista em
// Tarefas, para quem entra no Regem, e na página do link, para quem não tem login. Depois de cada toque, a lista de agora vem na resposta.

/** O que espera por ela agora. `itens` nulo: ainda não leu, ou a primeira leitura falhou. */
export function useParaConfirmar(buscar: () => Promise<ItemParaConfirmar[]>) {
  const [itens, setItens] = useState<ItemParaConfirmar[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [confirmou, setConfirmou] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(
    () =>
      void ler(
        buscar,
        (l) => {
          setItens(l);
          setFalhou(false);
        },
        () => setFalhou(true),
      ),
    [ler, buscar],
  );
  useEffect(() => carregar(), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);
  /** A lista que veio com a confirmação. A leitura que já tinha saído não a desfaz. */
  const trocar = useCallback(
    (l: ItemParaConfirmar[]) => {
      ler.invalidar();
      setItens(l);
      setConfirmou(true);
    },
    [ler],
  );
  /** Confirmado o último, o bloco continua até ela sair da página: é nele que está o "confirmado". */
  return { itens: itens ?? [], leu: itens !== null, falhou, aparece: confirmou || !!itens?.length, carregar, trocar };
}

const semMaiuscula = (frase: string) => `${frase.charAt(0).toLowerCase()}${frase.slice(1)}`;

export function ParaConfirmar({ itens, confirmar, aoMudar, reler, oErro }: {
  itens: readonly ItemParaConfirmar[];
  confirmar: (que: ItemParaConfirmar['que'], id: string) => Promise<Confirmou>;
  aoMudar: (itens: ItemParaConfirmar[]) => void;
  /** O que ela tocou não espera mais por ela: alguém desfez a anotação. */
  reler: () => void;
  oErro: (e: unknown) => string;
}) {
  const daqui = useId();
  const [enviando, setEnviando] = useState<string | null>(null);
  const [recado, setRecado] = useState('');
  const [erro, setErro] = useState<{ de: string; texto: string } | null>(null);
  const irPara = useLevarOFoco();

  async function tocar(i: ItemParaConfirmar) {
    setEnviando(i.id);
    setErro(null);
    setRecado('');
    try {
      const r = await confirmar(i.que, i.id);
      setRecado(`${i.titulo}: ${semMaiuscula(r.feito)}`);
      aoMudar(r.itens);
      irPara(`${daqui}-recado`, true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ANOTACAO_NAO_ENCONTRADA') {
        setRecado(`${i.titulo}: não espera mais por você.`);
        reler();
      } else setErro({ de: i.id, texto: oErro(e) });
    } finally {
      setEnviando(null);
    }
  }

  return (
    <div className="grid gap-2 text-sm">
      {recado && (
        <p id={`${daqui}-recado`} tabIndex={-1} role="status" className="m-0 break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {recado}
        </p>
      )}
      {itens.length > 0 && (
        <>
          <p className="m-0 break-words text-foreground/75">Confirme só o que for verdade. Se algo está errado, não confirme e avise a loja.</p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {itens.map((i) => {
              const botao = enviando === i.id ? 'Confirmando…' : i.botao;
              return (
                <li key={`${i.que}-${i.id}`} className="grid gap-1.5 rounded-xl border border-border bg-card p-4" data-confirmar={`${i.que}/${i.id}`}>
                  <h3 className="m-0 break-words font-semibold">{i.titulo}</h3>
                  <p className="m-0 break-words text-foreground/75">{i.texto}</p>
                  {i.licao && (
                    <ul className="m-0 grid gap-1 pl-5">
                      {i.licao.map((linha) => (
                        <li key={linha} className="list-disc break-words">
                          {linha}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div>
                    <Button type="button" disabled={enviando !== null} aria-label={`${botao}: ${i.titulo}`} onClick={() => void tocar(i)}>
                      {botao}
                    </Button>
                  </div>
                  {erro?.de === i.id && (
                    <p role="alert" className="m-0 break-words text-destructive">
                      {erro.texto}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
