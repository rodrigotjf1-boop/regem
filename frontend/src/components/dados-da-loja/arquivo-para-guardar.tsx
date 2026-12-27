'use client';

import { useRef, useState } from 'react';
import { ACEITA_DA_FOTO, FOTO_NAO_ABRIU, pareceFoto } from '@/lib/foto-para-mandar';
import { Input } from '@/components/ui/input';
import { ehPdf, novaFoto } from '@/components/vencimentos/leitor/fotos';
import { Campo, ligado } from './pecas';

// A FOTO OU O PAPEL QUE VAI JUNTO de uma ação dos dados: o pedido assinado de quem levou a gravação, a câmera virada, a placa na parede. Opcional em
// todas: sem ela, a ação vale do mesmo jeito. O Regem não recebe vídeo nem imagem de câmera.

/** O limite do servidor. */
const LIMITE = 5 * 1024 * 1024;

/** A foto vira um JPG menor no aparelho; o PDF vai como está. */
async function preparar(arquivo: File, comPdf: boolean): Promise<File> {
  if (comPdf && ehPdf(arquivo)) {
    if (arquivo.size > LIMITE) throw new Error('O PDF passa de 5 MB. Mande uma foto do papel.');
    return arquivo;
  }
  if (!pareceFoto(arquivo)) throw new Error(comPdf ? 'Mande uma foto ou um PDF.' : 'Mande uma foto.');
  const foto = await novaFoto(arquivo).catch(() => {
    throw new Error(FOTO_NAO_ABRIU);
  });
  URL.revokeObjectURL(foto.url);
  if (foto.arquivo.size > LIMITE) throw new Error('A foto ficou grande demais. Tire outra mais de perto.');
  return foto.arquivo;
}

export function useArquivo({ comPdf }: { comPdf: boolean }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  // Quem troca de arquivo depressa fica com o último, mesmo que o primeiro termine de abrir depois.
  const vez = useRef(0);
  const escolher = async (novo: File | null) => {
    const minha = ++vez.current;
    setArquivo(null);
    setErro('');
    setLendo(!!novo);
    if (!novo) return;
    try {
      const pronto = await preparar(novo, comPdf);
      if (minha === vez.current) setArquivo(pronto);
    } catch (e) {
      if (minha === vez.current) setErro(e instanceof Error ? e.message : FOTO_NAO_ABRIU);
    } finally {
      if (minha === vez.current) setLendo(false);
    }
  };
  return { arquivo, lendo, erro, comPdf, escolher, pronto: !lendo && !erro };
}
export type ArquivoAberto = ReturnType<typeof useArquivo>;

export function CampoDoArquivo({ id, rotulo, dica, a }: { id: string; rotulo: string; dica: string; a: ArquivoAberto }) {
  const erro = a.erro || undefined;
  return (
    <Campo id={id} rotulo={rotulo} dica={a.lendo ? 'Um instante, estou abrindo o arquivo.' : dica} erro={erro}>
      <Input id={id} type="file" accept={a.comPdf ? `${ACEITA_DA_FOTO},application/pdf,.pdf` : ACEITA_DA_FOTO} onChange={(e) => void a.escolher(e.target.files?.[0] ?? null)} {...ligado(id, { dica: true, erro })} />
    </Campo>
  );
}
