'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { desligarCelularDoMister, fraseDoUso, lerCelularesDoMister, nomeDoCelular, quandoFalado, quantasUsam, type CelularDaPessoa, type CelularesDaEmpresa } from '@/lib/app-do-mister';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';

// O APLICATIVO DO MISTER EM MISTER › PESSOAS E NO RESUMO (App F1, mig 674; protótipo `mockups/regem-mister-app.html`, 12.5 e 12.6).
// Só aparece na empresa que tem o aplicativo. O presidente vê e desliga o celular de qualquer pessoa; o gerente, o próprio (o servidor
// nem manda os outros). Desligar o celular não mexe no WhatsApp; desligar o WhatsApp desliga os celulares junto.

/** Os celulares com o aplicativo, numa leitura à parte: a falha dela não derruba a tela que a usa. */
export function useCelularesDoMister() {
  const [celulares, setCelulares] = useState<CelularesDaEmpresa | null>(null);
  const [erro, setErro] = useState('');
  const leitura = useRef(soAMaisNova()).current;
  const ler = useCallback(() => {
    setErro('');
    return leitura(lerCelularesDoMister, setCelulares, (e) => setErro(handleApiError(e, 'Tente de novo.')));
  }, [leitura]);
  useEffect(() => {
    void ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);
  return { celulares, erro, ler };
}

export function FalhaDosCelulares({ erro, aoTentar }: { erro: string; aoTentar: () => void }) {
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
      <p className="min-w-0 flex-1 basis-56">Não consegui ler os celulares com o aplicativo do Mister. {erro}</p>
      <Button type="button" variant="outline" onClick={aoTentar}>
        Tentar de novo
      </Button>
    </div>
  );
}

/** Embaixo do WhatsApp da pessoa: cada celular dela com o aplicativo, quando usou e o "Desligar este celular". */
export function CelularesDaPessoa({ lista, aoDesligar }: { lista: CelularDaPessoa[]; aoDesligar: (c: CelularDaPessoa) => void }) {
  if (!lista.length) return <p className={`mt-1 text-xs ${texto2}`}>Ainda não entrou no aplicativo.</p>;
  return (
    <ul className="mt-2 space-y-2">
      {lista.map((c) => (
        <li key={c.id} className="min-w-0">
          <span className="block break-words">Aplicativo no {nomeDoCelular(c)}</span>
          <span className={`block text-xs ${texto2}`}>Usou {quandoFalado(c.usadoEm)}</span>
          <Button type="button" size="sm" variant="outline" className="mt-1" onClick={() => aoDesligar(c)} aria-label={`Desligar o celular ${nomeDoCelular(c)}`}>
            Desligar este celular
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function DesligarOCelular({ celular, dona, voce, aoFechar, aoDesligar }: { celular: CelularDaPessoa; dona: string; voce: boolean; aoFechar: () => void; aoDesligar: () => void }) {
  const [desligando, setDesligando] = useState(false);
  async function desligar() {
    setDesligando(true);
    try {
      await desligarCelularDoMister(celular.id);
      toast.success(`${celular.nome} desligado. Para voltar, é preciso entrar de novo com o código.`);
      aoDesligar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não deu para desligar este celular agora. Tente de novo.'));
      setDesligando(false);
    }
  }
  return (
    <Dialogo
      titulo={voce ? 'Desligar o seu celular' : `Desligar o celular de ${dona}`}
      aoFechar={aoFechar}
      alerta
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={desligando}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" onClick={() => void desligar()} disabled={desligando}>
            {desligando ? 'Desligando…' : 'Desligar'}
          </Button>
        </>
      }
    >
      <p className="break-words text-sm">
        O aplicativo do Mister fecha no <strong>{nomeDoCelular(celular)}</strong> e pede o código de novo. O WhatsApp {voce ? 'continua ligado' : 'desta pessoa continua ligado'} ao Mister.
      </p>
    </Dialogo>
  );
}

/** O cartão do Resumo: quantas pessoas usam, e como instalar. */
export function CartaoDoAppDoMister({ ligadas, aoAbrir }: { ligadas: number | null; aoAbrir: () => void }) {
  const { celulares, erro, ler } = useCelularesDoMister();
  if (!celulares?.ativo && !erro) return null;
  return (
    <Card className="p-4" role="region" aria-labelledby="mister-aplicativo">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mister-aplicativo" className="font-display text-lg font-semibold">
          Aplicativo do Mister
        </h2>
        {celulares?.ativo && <Selo tom="ok">ligado</Selo>}
      </div>
      {erro ? (
        <FalhaDosCelulares erro={erro} aoTentar={() => void ler()} />
      ) : (
        celulares && (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-64 text-sm">
              {ligadas !== null && <p className="font-semibold">{fraseDoUso(quantasUsam(celulares), ligadas)}</p>}
              <p className={texto2}>
                O mesmo Mister do WhatsApp, no celular. A pessoa entra com o número que ligou ao Mister e um código que chega no WhatsApp dela; cada uma vê só o que já podia ver.
              </p>
            </div>
            <Button type="button" variant="outline" onClick={aoAbrir}>
              Ver os celulares
            </Button>
          </div>
        )
      )}
    </Card>
  );
}
