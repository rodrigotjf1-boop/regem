'use client';

import { useRef, useState } from 'react';
import { LIMITE_DO_PAPEL_ASSINADO, type TipoDoEnvelope } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';

// "ANEXAR O PAPEL ASSINADO" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Contrato e assinatura", passo 3
// do "Assinar no papel"): a foto ou o PDF do papel com as duas assinaturas. Até 5 MB, foto (JPG, PNG, WebP) ou PDF —
// conferido aqui antes de mandar; o servidor confere de novo, pelos bytes, e guarda a cópia cifrada.

const TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const tamanho = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export function AnexarPapel({
  tipo,
  quem,
  quemLoja,
  aoFechar,
  aoAnexar,
}: {
  tipo: TipoDoEnvelope;
  quem: string;
  quemLoja: string;
  aoFechar: () => void;
  /** `true` = anexado (o diálogo fecha). */
  aoAnexar: (arquivo: File) => Promise<boolean>;
}) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState('');
  const [mandando, setMandando] = useState(false);
  const foto = useRef<HTMLInputElement>(null);
  const escolhido = useRef<HTMLInputElement>(null);

  function escolher(f: File | undefined) {
    setErro('');
    if (!f) return;
    if (!TIPOS_ACEITOS.includes(f.type)) {
      setArquivo(null);
      setErro('Mande uma foto (JPG, PNG ou WebP) ou o PDF do papel assinado.');
      return;
    }
    if (f.size > LIMITE_DO_PAPEL_ASSINADO) {
      setArquivo(null);
      setErro('O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.');
      return;
    }
    setArquivo(f);
  }

  async function anexar() {
    if (!arquivo) return;
    setMandando(true);
    const ok = await aoAnexar(arquivo);
    setMandando(false);
    if (ok) aoFechar();
  }

  return (
    <Dialogo
      titulo={tipo === 'termo_imagem' ? 'Anexar o termo assinado' : 'Anexar o papel assinado'}
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" disabled={mandando || !arquivo} onClick={() => void anexar()}>
            {mandando ? 'Anexando…' : 'Anexar a cópia'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0">
          A foto ou o PDF do papel com as duas assinaturas, a de {quem} e a de {quemLoja}, à mão. Confira se as páginas e as assinaturas aparecem inteiras.
        </p>
        <div className="space-y-2" role="group" aria-labelledby="contrato-copia-rotulo">
          <p id="contrato-copia-rotulo" className="m-0 font-bold">
            A cópia assinada
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => foto.current?.click()} data-foco-inicial>
              Tirar foto
            </Button>
            <Button type="button" variant="outline" onClick={() => escolhido.current?.click()}>
              Escolher o arquivo
            </Button>
          </div>
          <input
            ref={foto}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            aria-label="Tirar foto do papel assinado"
            tabIndex={-1}
            onChange={(e) => {
              escolher(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={escolhido}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className="hidden"
            aria-label="Escolher a foto ou o PDF do papel assinado"
            tabIndex={-1}
            onChange={(e) => {
              escolher(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {arquivo && (
            <p className="m-0 break-words" role="status">
              ✓ {arquivo.name} · {tamanho(arquivo.size)}
            </p>
          )}
          {erro && (
            <p className="m-0 text-destructive" role="alert">
              {erro}
            </p>
          )}
          <p className={`m-0 text-xs ${texto2}`}>Foto (JPG, PNG ou WebP) ou PDF, até 5 MB. Só o presidente e o gerente veem a cópia.</p>
        </div>
      </div>
    </Dialogo>
  );
}
