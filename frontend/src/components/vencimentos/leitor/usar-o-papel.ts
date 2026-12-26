'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/lib/toast';
import { FOTO_NAO_ABRIU } from '@/lib/foto-para-mandar';
import { mensagemDoErro } from '../partes';
import { GRANDE_DEMAIS, LIMITE_DO_ARQUIVO, MAX_FOTOS, ehPdf, juntarAsFotos, novaFoto, serveDeFoto, type FotoDoPapel } from './fotos';

// LEITOR DE DOCUMENTOS — o papel que a pessoa tem na mão: as fotos das páginas, na ordem, ou um PDF. O arquivo que se lê é o mesmo que
// se guarda: enquanto as páginas não mudam, as fotos são juntadas uma vez só.

export type Paginas = { fotos: FotoDoPapel[] } | { pdf: File };

export type OPapelNaMao = {
  /** `null` = nada escolhido ainda. */
  paginas: Paginas | null;
  fotos: FotoDoPapel[];
  pdf: File | null;
  /** A foto ainda está sendo aberta. */
  abrindo: boolean;
  /** Recebe o que a pessoa escolheu; com `trocar`, no lugar daquela página. Devolve como ficou, ou `null` se nada entrou. */
  receber: (lista: File[], trocar: number | null) => Promise<Paginas | null>;
  tirar: (pagina: number) => void;
  limpar: () => void;
  /**
   * O arquivo do que está na mão AGORA. Quem escolhe o PDF já começa a ler, antes de a tela se desenhar com ele: o que vem depois da
   * leitura não pode depender do que a tela via antes.
   */
  arquivo: () => Promise<File | null>;
};

const soltar = (f: FotoDoPapel) => URL.revokeObjectURL(f.url);
const asFotos = (p: Paginas | null): FotoDoPapel[] => (p && 'fotos' in p ? p.fotos : []);

function recusa(lista: File[], jaTem: number, trocar: number | null): string | null {
  if (lista.some(ehPdf)) {
    if (lista.length > 1 || jaTem > 0) return 'Mande o PDF sozinho, sem as fotos.';
    return lista[0].size > LIMITE_DO_ARQUIVO ? GRANDE_DEMAIS : null;
  }
  if (!lista.every(serveDeFoto)) return 'Escolha uma foto (JPG, PNG, WebP) ou um PDF.';
  return trocar === null && jaTem + lista.length > MAX_FOTOS ? `São até ${MAX_FOTOS} fotos por papel. Com mais páginas, mande um PDF.` : null;
}

export function useOPapel(): OPapelNaMao {
  const [paginas, setPaginas] = useState<Paginas | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const agora = useRef<Paginas | null>(null);
  const aqui = useRef(true);
  const junto = useRef<{ de: unknown; arquivo: File } | null>(null);
  useEffect(() => {
    aqui.current = true;
    return () => {
      aqui.current = false;
      asFotos(agora.current).forEach(soltar);
    };
  }, []);

  const por = useCallback((p: Paginas | null) => {
    agora.current = p;
    setPaginas(p);
  }, []);

  const receber = useCallback(
    async (lista: File[], trocar: number | null): Promise<Paginas | null> => {
      const erro = recusa(lista, asFotos(agora.current).length, trocar);
      if (erro) {
        toast.error(erro);
        return null;
      }
      if (ehPdf(lista[0])) {
        const p = { pdf: lista[0] };
        por(p);
        return p;
      }
      const novas: FotoDoPapel[] = [];
      setAbrindo(true);
      try {
        for (const a of trocar === null ? lista : lista.slice(0, 1)) novas.push(await novaFoto(a));
      } catch (e) {
        novas.forEach(soltar);
        if (aqui.current) toast.error(mensagemDoErro(e, FOTO_NAO_ABRIU));
        return null;
      } finally {
        setAbrindo(false);
      }
      // A gaveta fechou enquanto a foto abria.
      if (!aqui.current) {
        novas.forEach(soltar);
        return null;
      }
      const de = asFotos(agora.current);
      const p = { fotos: trocar === null ? [...de, ...novas] : de.map((f, i) => (i === trocar - 1 ? novas[0] : f)) };
      if (trocar !== null && de[trocar - 1]) soltar(de[trocar - 1]);
      por(p);
      return p;
    },
    [por],
  );

  const tirar = useCallback(
    (pagina: number) => {
      const de = asFotos(agora.current);
      if (de[pagina - 1]) soltar(de[pagina - 1]);
      const fotos = de.filter((_, i) => i !== pagina - 1);
      por(fotos.length ? { fotos } : null);
    },
    [por],
  );

  const limpar = useCallback(() => {
    asFotos(agora.current).forEach(soltar);
    junto.current = null;
    por(null);
  }, [por]);

  const arquivo = useCallback(async (): Promise<File | null> => {
    const p = agora.current;
    if (!p) return null;
    const de = 'pdf' in p ? p.pdf : p.fotos;
    if (junto.current?.de === de) return junto.current.arquivo;
    const pronto = 'pdf' in p ? p.pdf : await juntarAsFotos(p.fotos);
    junto.current = { de, arquivo: pronto };
    return pronto;
  }, []);

  return { paginas, fotos: asFotos(paginas), pdf: paginas && 'pdf' in paginas ? paginas.pdf : null, abrindo, receber, tirar, limpar, arquivo };
}
