'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { JEITO_DE_FALAR, PERGUNTAS_DO_COMECO, type PerguntaDoComeco } from '@/lib/perfil-do-mister';

// MISTER › JEITO E MEMÓRIA — as três perguntas do primeiro dia, uma de cada vez, e qualquer uma se pula. São as mesmas da conversa
// (`backend/src/modules/mister/perfil/perfil.conversa.ts`): a que foi respondida lá não volta aqui.

const PERGUNTA: Record<PerguntaDoComeco, string> = {
  hora: 'Tem alguma hora em que ele não deve mandar mensagem?',
  preocupa: 'O que mais preocupa você na loja hoje?',
  mostra: 'No começo, você quer ver um pouco de tudo, ou só o que pede a sua decisão?',
};
const botao = 'h-auto min-h-11 whitespace-normal py-2';

export function PerguntaDoPrimeiroDia({
  pergunta,
  feitas,
  assuntos,
  ocupado,
  aoResponder,
  aoIrAoHorario,
}: {
  pergunta: PerguntaDoComeco;
  feitas: number;
  assuntos: string[];
  ocupado: boolean;
  /** `dito`: o recado depois de gravar. Nulo: nada a dizer. */
  aoResponder: (resposta: string, dito: string | null) => void;
  aoIrAoHorario: () => void;
}) {
  const [area, setArea] = useState('');
  return (
    <Card className="space-y-3 border-info p-4 sm:p-5" role="region" aria-labelledby="t-comeco">
      <div>
        <p className={`text-sm font-semibold ${texto2}`}>
          Para acertar o seu jeito · pergunta {Math.min(feitas + 1, PERGUNTAS_DO_COMECO)} de {PERGUNTAS_DO_COMECO}
        </p>
        <h2 id="t-comeco" className="break-words font-display text-lg font-bold">
          {PERGUNTA[pergunta]}
        </h2>
      </div>
      {pergunta === 'preocupa' && (
        <div className="max-w-sm space-y-1">
          <Label htmlFor="perfil-preocupa">Área da loja</Label>
          <Select id="perfil-preocupa" value={area} disabled={ocupado} onChange={(e) => setArea(e.target.value)}>
            <option value="" disabled>
              Escolha
            </option>
            {assuntos
              .filter((a) => a !== JEITO_DE_FALAR)
              .map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
          </Select>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {pergunta === 'hora' && (
          <>
            <Button type="button" className={botao} disabled={ocupado} onClick={aoIrAoHorario}>
              Escolher o horário
            </Button>
            <Button type="button" variant="outline" className={botao} disabled={ocupado} onClick={() => aoResponder('respondi', 'Certo. Qualquer hora serve.')}>
              Qualquer hora serve
            </Button>
          </>
        )}
        {pergunta === 'preocupa' && (
          <Button type="button" className={botao} disabled={ocupado || !area} onClick={() => aoResponder(area, 'Anotado em "Você me disse".')}>
            Responder
          </Button>
        )}
        {pergunta === 'mostra' && (
          <>
            <Button type="button" variant="outline" className={botao} disabled={ocupado} onClick={() => aoResponder('tudo', 'Anotado em "Você me disse".')}>
              Um pouco de tudo
            </Button>
            <Button type="button" variant="outline" className={botao} disabled={ocupado} onClick={() => aoResponder('decisao', 'Anotado em "Você me disse".')}>
              Só o que eu decido
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" className={botao} disabled={ocupado} onClick={() => aoResponder('pular', null)}>
          Pular
        </Button>
      </div>
    </Card>
  );
}
