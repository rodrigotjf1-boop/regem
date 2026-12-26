'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import { grau, noCampo, type LeituraDaFoto } from '@/lib/cozinha';
import { fotoReduzida } from './foto-do-visor';

// A FOTO DO VISOR (SA-4): ela é a prova, e a leitura só PROPÕE o número. Quem escreve e confirma é a pessoa. Sem conexão a foto não sobe
// (ela não entra na fila do aparelho), e a medida segue pelo número escrito.

interface Foto {
  /** O endereço da foto neste aparelho, para a miniatura. */
  endereco: string;
  lendo: boolean;
  leitura: LeituraDaFoto | null;
  erro: string | null;
}

/** `aoLer`: o número que a foto propôs. Só a foto mais nova vale (V64). */
export function useFotoDoVisor(aoLer: (lido: number) => void) {
  const [foto, setFoto] = useState<Foto | null>(null);
  const vez = useRef(0);
  const endereco = useRef<string | null>(null);
  const largar = () => {
    if (endereco.current) URL.revokeObjectURL(endereco.current);
    endereco.current = null;
  };
  useEffect(
    () => () => {
      vez.current++;
      largar();
    },
    [],
  );
  return {
    foto,
    tirar() {
      vez.current++;
      largar();
      setFoto(null);
    },
    async escolher(arquivo: File) {
      const minha = ++vez.current;
      largar();
      const aqui = (endereco.current = URL.createObjectURL(arquivo));
      setFoto({ endereco: aqui, lendo: true, leitura: null, erro: null });
      try {
        const leitura = await apiCozinha.lerFoto(await fotoReduzida(arquivo));
        if (vez.current !== minha) return;
        setFoto({ endereco: aqui, lendo: false, leitura, erro: null });
        if (leitura.lido !== null) aoLer(leitura.lido);
      } catch (e) {
        if (vez.current !== minha) return;
        const semRede = e instanceof ApiError && e.status === 0;
        const erro = semRede ? 'Sem conexão: a foto não foi enviada. Escreva o que o visor marca.' : handleApiError(e, 'A foto não foi enviada agora. Escreva o que o visor marca.');
        setFoto({ endereco: aqui, lendo: false, leitura: null, erro });
      }
    },
  };
}
export type FotoDoVisor = ReturnType<typeof useFotoDoVisor>;

/** `escrito`: o número que está no campo. Quando ele não é o da foto, a tela diz os dois, e vale o da pessoa. */
export function FotoLida({ f, escrito, dica, aoUsar }: { f: FotoDoVisor; escrito: number | null; dica: string; aoUsar: (texto: string) => void }) {
  const id = useId();
  const { foto } = f;
  const lido = foto?.leitura?.lido ?? null;
  const outro = lido !== null && escrito !== null && escrito !== lido;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {foto && (
          // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
          <img src={foto.endereco} alt="A foto do visor" className="h-20 w-20 flex-none rounded-md border border-border object-cover" />
        )}
        <span className="flex flex-wrap gap-2">
          <label
            htmlFor={id}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-secondary"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            {foto ? 'Tirar outra foto' : 'Foto do visor'}
            <input
              id={id}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                e.target.value = '';
                if (arquivo) void f.escolher(arquivo);
              }}
            />
          </label>
          {foto && (
            <Button type="button" variant="outline" onClick={f.tirar}>
              {foto.lendo ? 'Seguir sem a foto' : 'Tirar a foto daqui'}
            </Button>
          )}
        </span>
      </div>
      <div className="space-y-2 text-sm" aria-live="polite">
        {!foto && <p className={`break-words ${texto2}`}>{dica}</p>}
        {foto?.lendo && <p>Lendo a foto…</p>}
        {foto?.erro && <p className="break-words font-semibold">{foto.erro}</p>}
        {foto?.leitura && !outro && <p className="break-words font-semibold">{foto.leitura.texto}</p>}
        {outro && (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-52 break-words font-semibold">
              Li {grau(lido)}, e você escreveu {grau(escrito)}. Vale o que você confirmar.
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => aoUsar(noCampo(lido))}>
              Usar {grau(lido)}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
