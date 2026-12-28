'use client';

import { useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { DO_QUE_CUIDA, type Cuida } from '@/lib/pacote-contador';
import { PaginaAberta } from '@/components/pacote-do-escritorio/pagina-aberta';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '../contas/leitura';
import { VOLTAR_AS_PARTES } from './gaveta-da-parte';

// "VER COMO O CONTADOR VÊ" (PC-4), só do presidente: a mesma página que cada pessoa do escritório abre. Antes do envio, com o que iria agora; depois, com o que foi a ela.

function APagina({ mes, pessoaId, vez }: { mes: string; pessoaId: string; vez: number }) {
  const { l, carregar } = useLeitura(() => apiPacote.comoOContadorVe(mes, pessoaId), vez, 'Não consegui montar a página agora.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Montando a página…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  return (
    <div className="space-y-4">
      {l.velha && <Falhou msg={`${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />}
      <p className={`break-words text-sm ${texto2}`}>{l.v.topo}</p>
      <PaginaAberta pagina={l.v} />
    </div>
  );
}

export function GavetaComoOContadorVe({ mes, pessoas, vez, aoFechar }: {
  mes: string;
  /** Quem recebeu ou, antes do envio, quem vai receber. */
  pessoas: readonly { id: string; nome: string; cuida: Cuida }[];
  /** Muda quando o mês é lido de novo por baixo da gaveta. */
  vez: number;
  aoFechar: () => void;
}) {
  const [escolhida, setEscolhida] = useState('');
  // Quem saiu da lista por baixo da gaveta não deixa a página sem ninguém.
  const quem = pessoas.find((p) => p.id === escolhida) ?? pessoas[0];
  return (
    <Gaveta
      larga
      titulo="Como o contador vê"
      aoFechar={aoFechar}
      voltarPara={VOLTAR_AS_PARTES}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-5">
        {pessoas.length > 1 && (
          <div className="max-w-sm space-y-1">
            <Label htmlFor="pacote-quem-abre">Quem abre</Label>
            <Select id="pacote-quem-abre" value={quem?.id ?? ''} onChange={(e) => setEscolhida(e.target.value)}>
              {pessoas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}, {DO_QUE_CUIDA[p.cuida]}
                </option>
              ))}
            </Select>
          </div>
        )}
        <p className={`break-words text-sm ${texto2}`}>É só para ver: daqui nada se baixa nem se confirma.</p>
        {quem && <APagina key={quem.id} mes={mes} pessoaId={quem.id} vez={vez} />}
      </div>
    </Gaveta>
  );
}
