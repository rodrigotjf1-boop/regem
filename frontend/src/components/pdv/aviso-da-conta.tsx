'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { api } from '@/lib/api';
import {
  avisoDoProduto, DESLIGADO_A_CADA_MS, LEITURA_VALE_MS, LER_A_CADA_MS, lerAviso, MOTIVOS, TEM_SHOW, type AvisoDaConta, type AvisoQueSeguiu, type CobrancaComAviso,
} from '@/lib/aviso-da-conta';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';

type Seguir = (dito?: AvisoQueSeguiu) => void;
interface Pergunta {
  cobranca: CobrancaComAviso;
  noite: string;
  regra: { titulo: string; texto: string };
  seguir: Seguir;
}
/** "Tem show hoje" vale para as próximas vezes neste aparelho, até o dia do turno virar. */
let showDitoNaNoite: string | null = null;

/**
 * O AVISO NA HORA DE LANÇAR, igual na comanda, na mesa, no garçom e no Balcão. `seguir` roda na hora quando não há aviso, e com o motivo quando a
 * pessoa segue; "Não lançar" não faz nada. A leitura que falha não aparece: a tela de vender nunca para por causa dela.
 */
export function useAvisoDaConta(): {
  /** `jaDisse`: o motivo que este pedido já tem para o mesmo item. */
  doProduto: (produtoId: string, seguir: Seguir, jaDisse?: AvisoQueSeguiu | null) => void;
  /** Os 10% numa venda de balcão. */
  dosDez: (seguir: Seguir) => void;
  dialogo: ReactNode;
} {
  const lido = useRef<{ aviso: AvisoDaConta | null; em: number } | null>(null);
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);

  useEffect(() => {
    let montado = true;
    let lendo = false;
    const ler = async () => {
      const antes = lido.current;
      if (lendo || (antes && !antes.aviso && performance.now() - antes.em < DESLIGADO_A_CADA_MS)) return;
      lendo = true;
      const aviso = await api.avisoDaConta().then(lerAviso, () => undefined);
      lendo = false;
      if (montado && aviso !== undefined) lido.current = { aviso, em: performance.now() };
    };
    void ler();
    const parar = lerComAbaVisivel(() => void ler(), LER_A_CADA_MS);
    return () => {
      montado = false;
      parar();
    };
  }, []);

  const agora = (): AvisoDaConta | null => (lido.current && performance.now() - lido.current.em < LEITURA_VALE_MS ? lido.current.aviso : null);
  const perguntar = (a: AvisoDaConta | null, cobranca: CobrancaComAviso | null, seguir: Seguir) => {
    const regra = cobranca && a?.regras[cobranca];
    if (!a || !cobranca || !regra) return seguir();
    if (cobranca === 'couvert' && showDitoNaNoite === a.noite) return seguir({ cobranca, motivo: TEM_SHOW });
    setPergunta({ cobranca, noite: a.noite, regra, seguir });
  };

  return {
    doProduto: (produtoId, seguir, jaDisse) => {
      const a = agora();
      const cobranca = avisoDoProduto(a, produtoId);
      if (cobranca && jaDisse?.cobranca === cobranca) return seguir(jaDisse);
      perguntar(a, cobranca, seguir);
    },
    dosDez: (seguir) => perguntar(agora(), 'balcao', seguir),
    dialogo: pergunta && (
      <DialogoDoAviso
        pergunta={pergunta}
        aoFechar={() => setPergunta(null)}
        aoSeguir={(motivo) => {
          if (pergunta.cobranca === 'couvert') showDitoNaNoite = pergunta.noite;
          setPergunta(null);
          pergunta.seguir({ cobranca: pergunta.cobranca, motivo });
        }}
      />
    ),
  };
}

function DialogoDoAviso({ pergunta: { cobranca, regra }, aoFechar, aoSeguir }: { pergunta: Pergunta; aoFechar: () => void; aoSeguir: (motivo: string) => void }) {
  const id = useId();
  const [motivo, setMotivo] = useState('');
  const prontos = cobranca === 'couvert' ? [] : MOTIVOS[cobranca];
  const dito = motivo.trim();
  return (
    <Dialogo
      titulo={regra.titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            {cobranca === 'balcao' ? 'Deixar sem a taxa' : 'Não lançar'}
          </Button>
          {cobranca === 'couvert' ? (
            <Button type="button" onClick={() => aoSeguir(TEM_SHOW)}>{TEM_SHOW}</Button>
          ) : (
            <Button type="button" disabled={dito.length < 3} onClick={() => aoSeguir(dito)}>{cobranca === 'balcao' ? 'Cobrar com o motivo' : 'Lançar com o motivo'}</Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="[overflow-wrap:anywhere]">{regra.texto}</p>
        {prontos.length > 0 && (
          <>
            <div role="group" aria-labelledby={`${id}-porque`}>
              <p id={`${id}-porque`} className="mb-1 font-semibold">Se for lançar, por quê?</p>
              <div className="flex flex-wrap gap-2">
                {prontos.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={dito === p}
                    onClick={() => setMotivo(p)}
                    className={`min-h-11 max-w-full rounded-lg border px-3 py-1.5 text-left [overflow-wrap:anywhere] ${dito === p ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-motivo`} className="text-sm">Ou escreva</Label>
              <Input id={`${id}-motivo`} value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} />
            </div>
          </>
        )}
        <p className="text-secondary-foreground">O aviso não trava a venda. O que você escolher fica anotado com o seu nome.</p>
      </div>
    </Dialogo>
  );
}
