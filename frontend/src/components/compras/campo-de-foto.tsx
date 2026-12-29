'use client';

import { useId, useState } from 'react';
import { Camera } from 'lucide-react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { fotoNaTela } from '@/lib/api-cozinha';
import { DialogoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';

// A FOTO QUE FICA DE PROVA nas compras: a da diferença, a do que veio com problema, as duas do destilado e a da licença do fornecedor. A foto
// costuma já estar no celular de quem recebeu, então o botão aceita a câmera e a galeria. A guardada continua à vista enquanto a nova sobe, e
// a que falha não leva a de antes.

const MINIATURA = 'h-20 w-20 flex-none overflow-hidden rounded-md border border-border bg-secondary';
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** A rede que caiu chega do envio como um erro sem situação. Com ela, a tela diz também o que dá para fazer sem a foto. */
const mandar = (arquivo: File) =>
  api.upload(arquivo).catch((e: unknown) => {
    throw e instanceof ApiError ? e : new ApiError({ status: 0, code: 'NETWORK', message: handleApiError(e) });
  });

/** A miniatura do que já está guardado: o toque abre a foto inteira. `nome`: "foto do lacre". */
export function FotoGuardada({ nome, endereco }: { nome: string; endereco: string }) {
  const [aberta, setAberta] = useState(false);
  /** O endereço que não abriu: outro, trocado depois, tenta de novo. */
  const [falhou, setFalhou] = useState('');
  return (
    <>
      <button type="button" aria-label={`Ver a ${nome}`} onClick={() => setAberta(true)}
        className={`${MINIATURA} grid place-items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`}>
        {falhou === endereco ? (
          <Camera className={`h-6 w-6 ${texto2}`} aria-hidden="true" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- o endereço é o do armazém de fotos, ou o do servidor da loja
          <img src={fotoNaTela(endereco)} alt="" className="h-full w-full object-cover" onError={() => setFalhou(endereco)} />
        )}
      </button>
      {aberta && <DialogoDaFoto titulo={maiuscula(nome)} endereco={endereco} aoFechar={() => setAberta(false)} />}
    </>
  );
}

export function CampoDeFoto({ nome, endereco, aoChegar, aoTirar, semFoto, dica, ocupado = false, id }: {
  /** "foto", "foto do lacre": sempre no feminino. */
  nome: string;
  /** O da foto guardada, ou o da que acabou de subir. */
  endereco: string | null;
  aoChegar: (endereco: string) => void;
  /** Sem ele, a foto só se troca. */
  aoTirar?: () => void;
  /** O que a pessoa faz quando a foto não sobe. */
  semFoto: string;
  dica?: string;
  ocupado?: boolean;
  id?: string;
}) {
  const proprio = useId();
  const campo = id ?? proprio;
  const f = useFoto({
    mandar,
    // Quem guarda é a tela: daqui em diante, a foto é a do endereço.
    aoChegar: (r: { url: string }) => {
      f.tirar();
      aoChegar(r.url);
    },
    semFoto,
  });
  const { foto } = f;
  const subindo = !!foto?.indo;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {subindo ? (
          // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
          <img src={foto.aqui} alt="" className={`${MINIATURA} object-cover opacity-60`} />
        ) : (
          endereco && <FotoGuardada nome={nome} endereco={endereco} />
        )}
        <span className="flex min-w-0 flex-wrap gap-2">
          {subindo ? (
            <Button type="button" variant="outline" onClick={f.tirar}>Cancelar</Button>
          ) : (
            <label htmlFor={campo}
              className={`inline-flex min-h-11 items-center gap-2 rounded-md border border-input bg-card px-4 py-2 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${
                ocupado ? 'cursor-default opacity-60' : 'cursor-pointer hover:bg-secondary'
              }`}>
              <Camera className="h-4 w-4 flex-none" aria-hidden="true" />
              {endereco ? `Trocar a ${nome}` : `Pôr a ${nome}`}
              <input id={campo} type="file" accept="image/*" className="sr-only" disabled={ocupado}
                onChange={(e) => {
                  const arquivo = e.target.files?.[0];
                  e.target.value = '';
                  if (arquivo) void f.escolher(arquivo);
                }} />
            </label>
          )}
          {endereco && aoTirar && !subindo && (
            <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" disabled={ocupado} onClick={aoTirar}>Remover a {nome}</Button>
          )}
        </span>
      </div>
      <div aria-live="polite" className="text-sm">
        {subindo ? <p>Mandando a foto…</p> : !endereco && !foto?.erro && dica && <p className={`break-words text-xs ${texto2}`}>{dica}</p>}
      </div>
      {foto?.erro && <p role="alert" className="break-words text-sm font-semibold text-destructive">{foto.erro}</p>}
    </div>
  );
}
