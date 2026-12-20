'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { ARQUIVO_NAO_SERVE, ARQUIVO_PASSA_DO_LIMITE, LIMITE_DO_ARQUIVO, TIPOS_DO_ARQUIVO } from '@/lib/api-entregadores';

// O CAMPO DE ARQUIVO das telas do entregador (o documento da pasta e a NFS-e): o tipo e os 5 MB conferidos aqui antes de mandar; o
// servidor confere de novo, pelos bytes. O nome do arquivo escolhido fica escrito embaixo.
export function CampoDeArquivo({
  id,
  rotulo,
  arquivo,
  aoEscolher,
  desligado,
}: {
  id: string;
  rotulo: string;
  arquivo: File | null;
  aoEscolher: (f: File | null) => void;
  desligado: boolean;
}) {
  const [erro, setErro] = useState('');

  function escolher(f: File | undefined) {
    const recusa = !f ? '' : !TIPOS_DO_ARQUIVO.includes(f.type) ? ARQUIVO_NAO_SERVE : f.size > LIMITE_DO_ARQUIVO ? ARQUIVO_PASSA_DO_LIMITE : '';
    setErro(recusa);
    aoEscolher(f && !recusa ? f : null);
  }

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input
        id={id}
        type="file"
        accept={TIPOS_DO_ARQUIVO.join(',')}
        disabled={desligado}
        aria-invalid={!!erro}
        aria-describedby={`${id}-estado`}
        onChange={(e) => escolher(e.target.files?.[0])}
        className="h-auto min-h-11 min-w-0 max-w-sm text-sm"
      />
      <p id={`${id}-estado`} className={`m-0 break-words text-xs ${erro ? 'font-semibold text-destructive' : texto2}`} role={erro ? 'alert' : 'status'}>
        {erro || (arquivo ? `✓ ${arquivo.name}` : '')}
      </p>
    </div>
  );
}
