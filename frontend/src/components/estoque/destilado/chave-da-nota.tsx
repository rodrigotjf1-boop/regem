'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ScanBarcode } from 'lucide-react';
import { TEXTO_DO_ERRO_NA_CHAVE, chaveNoCampo, chaveTemLetras, erroNoCampo, quantosNumeros } from '@/lib/destilado';
import { cn } from '@/lib/utils';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { useLeitorDaChave } from './usar-leitor-da-chave';

/**
 * A CHAVE DA NOTA, digitada, colada ou lida pela câmera, de quatro em quatro como está no papel. O campo tem mais de uma linha para a chave caber
 * inteira no celular: quem confere compara número por número. Quase toda chave é só número, e é esse o teclado que abre; a de quem tem o CNPJ novo
 * traz letras, e o botão de baixo troca o teclado. `aoLer`: a câmera leu, e a tela decide para onde vai o foco.
 */
export function ChaveDaNota({ id, valor, ocupado, aoMudar, aoLer }: {
  id: string;
  valor: string;
  ocupado: boolean;
  aoMudar: (chave: string) => void;
  aoLer: () => void;
}) {
  const campo = useRef<HTMLTextAreaElement>(null);
  /** Os espaços entram sozinhos: quem corrige um número no meio continua onde estava. */
  const cursor = useRef<number | null>(null);
  const [letras, setLetras] = useState(() => chaveTemLetras(valor));
  const camera = useLeitorDaChave((chave) => {
    aoMudar(chave);
    aoLer();
  });
  const erro = erroNoCampo(valor);
  const dica = quantosNumeros(valor);
  const doErro = erro ? TEXTO_DO_ERRO_NA_CHAVE[erro] : undefined;

  useLayoutEffect(() => {
    if (cursor.current !== null && document.activeElement === campo.current) campo.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });

  return (
    <div className="min-w-0 space-y-2">
      <Campo id={id} rotulo="44 números, embaixo do código de barras da nota" dica={dica} erro={doErro}>
        <textarea
          id={id}
          ref={campo}
          rows={2}
          // Três linhas no celular (quatro no mais estreito), duas no computador: os 11 grupos à vista, sem rolar.
          className={cn(AREA_DE_TEXTO, 'h-[7.25rem] resize-none font-mono leading-6 min-[360px]:h-[5.75rem] sm:h-[4.25rem]', erro && 'border-destructive')}
          inputMode={letras ? 'text' : 'numeric'}
          autoCapitalize={letras ? 'characters' : 'none'}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="0000 0000 0000…"
          value={valor}
          disabled={ocupado}
          onChange={(e) => {
            const { value, selectionStart } = e.target;
            cursor.current = chaveNoCampo(value.slice(0, selectionStart)).length;
            aoMudar(chaveNoCampo(value));
          }}
          onKeyDown={(e) => {
            // O leitor de mesa "digita" a chave e termina com Enter.
            if (e.key === 'Enter') e.preventDefault();
          }}
          {...ligado(id, { dica, erro: doErro })}
        />
      </Campo>
      {/* O vídeo fica montado, escondido: a imagem entra nele no mesmo toque que liga a câmera. */}
      {camera.pode && (
        <video ref={camera.video} hidden={!camera.ligada} className="aspect-video w-full rounded-md bg-black object-cover" muted playsInline aria-label="A câmera, procurando a chave da nota" />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="min-h-11" aria-pressed={letras} disabled={ocupado}
          onClick={() => {
            const agora = !letras;
            setLetras(agora);
            if (!campo.current) return;
            // O celular escolhe o teclado quando o campo recebe o foco: a troca vem antes.
            campo.current.inputMode = agora ? 'text' : 'numeric';
            campo.current.focus();
          }}>
          A chave tem letras
        </Button>
        {camera.pode && (
          <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={ocupado} onClick={() => (camera.ligada ? camera.desligar() : void camera.ligar())}>
            <ScanBarcode className="h-4 w-4 flex-none" aria-hidden="true" /> {camera.ligada ? 'Fechar a câmera' : 'Ler com a câmera'}
          </Button>
        )}
      </div>
      <div role="status" className={`text-xs ${texto2}`}>
        {camera.ligada ? <p>Aponte para o código de barras da nota, ou para o QR Code do cupom.</p> : camera.aviso ? <p className="break-words text-foreground">{camera.aviso}</p> : null}
      </div>
    </div>
  );
}
