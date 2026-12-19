'use client';

import { useState } from 'react';
import { mandarDocumento, type TipoDoDocumentoDaPessoa } from '@/lib/api-admissao-publica';
import { Erro } from './campos';
import { recusaDoArquivo, type Erros } from './estado-do-formulario';

// Passo 2 — "Documento com foto" (protótipo, linhas 2692–2700): o RG ou a CNH, frente e verso, por foto ou arquivo. Cada
// lado vai à nuvem na hora em que a pessoa escolhe (cifrado lá; nada fica no aparelho) e a página relê o que chegou. O
// verso pode faltar quando a frente é um PDF (o PDF costuma ter as duas faces). O limite de 5 MB e o tipo são conferidos
// aqui antes de mandar; o servidor confere de novo, pelos bytes.

type Lado = { tipo: TipoDoDocumentoDaPessoa; titulo: string };
const LADOS: Lado[] = [
  { tipo: 'doc_frente', titulo: 'Frente' },
  { tipo: 'doc_verso', titulo: 'Verso' },
];

const CLASSE_DO_BOTAO =
  'inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-not-allowed peer-disabled:opacity-60';

export function PassoDocumento({
  codigo,
  documentos,
  frenteEmPdf,
  aoEnviar,
  erros,
}: {
  codigo: string;
  documentos: TipoDoDocumentoDaPessoa[];
  frenteEmPdf: boolean;
  /** Depois de cada envio: a página relê o que chegou (a frente em PDF, o verso). Recebe o que a resposta confirmou. */
  aoEnviar: (tipo: TipoDoDocumentoDaPessoa, ehPdf: boolean) => Promise<void>;
  erros: Erros;
}) {
  const [enviando, setEnviando] = useState<TipoDoDocumentoDaPessoa | null>(null);
  const [falhas, setFalhas] = useState<Partial<Record<TipoDoDocumentoDaPessoa, string>>>({});

  const escolher = async (tipo: TipoDoDocumentoDaPessoa, entrada: HTMLInputElement) => {
    const arquivo = entrada.files?.[0];
    entrada.value = ''; // a mesma foto pode ser escolhida de novo
    if (!arquivo || enviando) return;
    const recusa = recusaDoArquivo(arquivo);
    if (recusa) {
      setFalhas((f) => ({ ...f, [tipo]: recusa }));
      return;
    }
    setEnviando(tipo);
    setFalhas((f) => ({ ...f, [tipo]: undefined }));
    try {
      const r = await mandarDocumento(codigo, tipo, arquivo);
      await aoEnviar(r.tipo, arquivo.type === 'application/pdf');
    } catch (e) {
      setFalhas((f) => ({ ...f, [tipo]: e instanceof Error && e.message ? e.message : 'Não consegui mandar. Tente de novo.' }));
    } finally {
      setEnviando(null);
    }
  };

  return (
    <div className="grid gap-3" data-campo="documento">
      <p className="text-sm text-foreground/75">
        Mande o RG ou a CNH (a carteira de motorista), frente e verso, por foto ou arquivo. Serve para conferir que é você.
      </p>
      <ul className="grid gap-2" aria-label="Lados do documento">
        {LADOS.map((l) => {
          const chegou = documentos.includes(l.tipo);
          const dispensado = l.tipo === 'doc_verso' && !chegou && frenteEmPdf;
          const id = `ad-${l.tipo}`;
          const ocupado = enviando === l.tipo;
          return (
            <li key={l.tipo} className="grid gap-2 rounded-lg border border-border p-3" aria-labelledby={`${id}-titulo`}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span aria-hidden="true" className={chegou ? 'text-ok' : 'text-foreground/75'}>
                  {chegou ? '✓' : '·'}
                </span>
                <b id={`${id}-titulo`}>{l.titulo}</b>
                <span className="text-sm text-foreground/75" role="status">
                  {ocupado
                    ? 'Mandando…'
                    : chegou
                      ? 'Foto enviada'
                      : dispensado
                        ? 'A frente foi em PDF: o verso pode faltar'
                        : 'Falta mandar'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <span>
                  <input
                    id={`${id}-camera`}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="peer sr-only"
                    disabled={!!enviando}
                    onChange={(e) => void escolher(l.tipo, e.currentTarget)}
                  />
                  <label htmlFor={`${id}-camera`} className={CLASSE_DO_BOTAO}>
                    {chegou ? 'Tirar outra foto' : 'Tirar foto'}
                  </label>
                </span>
                <span>
                  <input
                    id={`${id}-arquivo`}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="peer sr-only"
                    disabled={!!enviando}
                    onChange={(e) => void escolher(l.tipo, e.currentTarget)}
                  />
                  <label htmlFor={`${id}-arquivo`} className={CLASSE_DO_BOTAO}>
                    {chegou ? 'Trocar o arquivo' : 'Escolher arquivo'}
                  </label>
                </span>
              </div>
              <Erro id={`${id}-erro`} texto={falhas[l.tipo]} />
            </li>
          );
        })}
      </ul>
      <Erro id="ad-documento-erro" texto={erros.documento} />
      <p className="text-xs text-foreground/75">
        A Carteira de Trabalho é digital e anda pelo seu CPF: não precisa mandar. Não pedimos título de eleitor nem comprovante
        de residência.
      </p>
    </div>
  );
}
