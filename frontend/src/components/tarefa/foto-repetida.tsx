'use client';

import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api';
import { impressaoDaImagem, type MarcaDaFoto } from '@/lib/marca-da-foto';

// A MESMA FOTO DE OUTRO DIA (OL-11; mig 654): antes de a tarefa fechar, o servidor compara a impressão da foto com as dos últimos dias da mesma
// tarefa. É só um aviso: a pessoa tira outra ou diz que é esta mesmo, e a tarefa fecha. Vale na tarefa que tem foto certa, na nuvem e na loja;
// fora disso o envio não devolve a impressão do arquivo, e a tela é a de sempre.

export interface FotoRepetida {
  /** A frase do servidor: "Esta foto é a mesma de sexta, 09/07. …" */
  texto: string;
  /** O endereço das fotos repetidas. */
  fotos: string[];
}

/** Nulo: a falha é outra. */
export function fotoRepetidaDe(e: unknown): FotoRepetida | null {
  if (!(e instanceof ApiError) || e.code !== 'FOTO_REPETIDA') return null;
  const fotos = (e.details as { fotos?: unknown } | null | undefined)?.fotos;
  return { texto: e.message, fotos: Array.isArray(fotos) ? fotos.filter((f): f is string => typeof f === 'string') : [] };
}

/** As impressões das fotos que subiram nesta tela. A conta da imagem corre enquanto a pessoa termina, e a gravação espera por ela. */
export function useMarcasDasFotos() {
  const marcas = useRef(new Map<string, Promise<MarcaDaFoto>>()).current;
  return {
    anotar({ url, arquivo }: { url: string; arquivo?: string }, enviado: File) {
      if (arquivo) marcas.set(url, impressaoDaImagem(enviado).then((imagem) => ({ foto: url, arquivo, imagem })));
    },
    /** As destas fotos; nada quando nenhuma tem. */
    async das(fotos: readonly string[]): Promise<MarcaDaFoto[] | undefined> {
      const achadas = (await Promise.all(fotos.map((f) => marcas.get(f)))).filter((m): m is MarcaDaFoto => !!m);
      return achadas.length ? achadas : undefined;
    },
  };
}

const QUE_QUEBRA = 'h-auto min-h-11 flex-1 basis-32 whitespace-normal px-2 py-2';

export function AvisoDaFotoRepetida({ texto, salvando, tirarOutra, ehEsta }: { texto: string; salvando: boolean; tirarOutra: () => void; ehEsta: () => void }) {
  return (
    <section className="space-y-3 rounded-md border border-warn/50 bg-warn/10 p-3" role="alert" aria-label="Foto repetida" data-foto-repetida>
      <p className="text-sm [overflow-wrap:anywhere]">{texto}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={QUE_QUEBRA} disabled={salvando} onClick={tirarOutra}>
          Tirar outra
        </Button>
        <Button type="button" variant="outline" className={QUE_QUEBRA} disabled={salvando} onClick={ehEsta}>
          É esta mesmo
        </Button>
      </div>
    </section>
  );
}
