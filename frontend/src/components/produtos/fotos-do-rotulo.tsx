'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { reduzirImagem } from '@/components/ui/image-upload';
import { texto2 } from '@/components/ui/lista';
import { handleApiError } from '@/lib/api';
import { apiAlimentos } from '@/lib/api-alimentos';
import type { LeituraDoRotulo } from '@/lib/avisos-ao-cliente';

// AS FOTOS DO RÓTULO (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-8): a lista de ingredientes e o "contém". A leitura só
// PROPÕE: ela preenche a marcação, e nada vale antes de uma pessoa conferir com o rótulo na mão. A foto não fica guardada.

/** A letra do rótulo é miúda: a foto vai maior do que as outras. */
const LADO_MAIOR = 2200;

const ESPACOS = [
  { id: 'lista', nome: 'Foto da lista de ingredientes' },
  { id: 'contem', nome: 'Foto do "contém"' },
] as const;
type Espaco = (typeof ESPACOS)[number]['id'];

interface Foto {
  /** O endereço da foto neste aparelho, para a miniatura. */
  endereco: string;
  lendo: boolean;
  leitura: LeituraDoRotulo | null;
  texto: string | null;
}

/** `aoLer`: o que uma foto trouxe, para somar ao que está marcado. Em cada espaço, só a foto mais nova vale (V64). */
export function useFotosDoRotulo(aoLer: (l: LeituraDoRotulo) => void) {
  const [fotos, setFotos] = useState<Partial<Record<Espaco, Foto>>>({});
  const vez = useRef<Record<Espaco, number>>({ lista: 0, contem: 0 }).current;
  const enderecos = useRef<Partial<Record<Espaco, string>>>({}).current;
  const somar = useRef(aoLer);
  somar.current = aoLer;
  const largar = useRef((e: Espaco) => {
    vez[e]++;
    const antigo = enderecos[e];
    if (antigo) URL.revokeObjectURL(antigo);
    delete enderecos[e];
  }).current;
  useEffect(() => () => ESPACOS.forEach((e) => largar(e.id)), [largar]);

  const todas = Object.values(fotos).flatMap((f) => (f ? [f] : []));
  return {
    fotos,
    lendo: todas.some((f) => f.lendo),
    lidas: todas.flatMap((f) => (f.leitura ? [f.leitura] : [])),
    tirar(e: Espaco) {
      largar(e);
      setFotos((a) => ({ ...a, [e]: undefined }));
    },
    /** Outro insumo: as fotos do anterior não valem para ele. */
    limpar() {
      ESPACOS.forEach((e) => largar(e.id));
      setFotos({});
    },
    async escolher(e: Espaco, arquivo: File) {
      largar(e);
      const minha = vez[e];
      const endereco = (enderecos[e] = URL.createObjectURL(arquivo));
      const mostrar = (f: Omit<Foto, 'endereco'>) => setFotos((a) => ({ ...a, [e]: { endereco, ...f } }));
      mostrar({ lendo: true, leitura: null, texto: null });
      try {
        const { lido, texto } = await apiAlimentos.lerRotulo(await reduzirImagem(arquivo, LADO_MAIOR));
        if (vez[e] !== minha) return;
        mostrar({ lendo: false, leitura: lido, texto });
        if (lido) somar.current(lido);
      } catch (erro) {
        if (vez[e] === minha) mostrar({ lendo: false, leitura: null, texto: `${handleApiError(erro, 'A foto não foi enviada agora.')} Dá para marcar com o rótulo na mão.` });
      }
    },
  };
}
export type FotosEmUso = ReturnType<typeof useFotosDoRotulo>;

export function FotosDoRotulo({ f }: { f: FotosEmUso }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ESPACOS.map((e) => (
          <Vaga key={e.id} nome={e.nome} foto={f.fotos[e.id] ?? null} aoEscolher={(a) => void f.escolher(e.id, a)} aoTirar={() => f.tirar(e.id)} />
        ))}
      </div>
      <p className={`text-xs ${texto2}`}>Eu leio e marco. Só vale depois que uma pessoa conferir com o rótulo na mão.</p>
    </div>
  );
}

function Vaga({ nome, foto, aoEscolher, aoTirar }: { nome: string; foto: Foto | null; aoEscolher: (a: File) => void; aoTirar: () => void }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <label
        htmlFor={id}
        className="flex min-h-20 cursor-pointer items-center gap-3 rounded-md border-2 border-dashed border-input bg-card p-3 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-secondary"
      >
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
          <img src={foto.endereco} alt="" className="h-14 w-14 flex-none rounded border border-border object-cover" />
        ) : (
          <Camera className="h-5 w-5 flex-none" aria-hidden="true" />
        )}
        <span className="min-w-0 break-words">
          {nome}
          {foto && <span className={`block text-xs font-normal ${texto2}`}>Tirar outra foto</span>}
        </span>
        <input
          id={id}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            const arquivo = e.target.files?.[0];
            e.target.value = '';
            if (arquivo) aoEscolher(arquivo);
          }}
        />
      </label>
      {/* Sempre no mesmo lugar: é a mudança do texto que o leitor de tela diz. */}
      <p role="status" className="break-words text-sm font-semibold">
        {foto?.lendo ? 'Lendo a foto…' : foto?.texto}
      </p>
      {foto && (
        <Button type="button" size="sm" variant="outline" onClick={aoTirar} aria-label={`${foto.lendo ? 'Seguir sem a foto' : 'Tirar a foto daqui'}: ${nome}`}>
          {foto.lendo ? 'Seguir sem a foto' : 'Tirar a foto daqui'}
        </Button>
      )}
    </div>
  );
}
