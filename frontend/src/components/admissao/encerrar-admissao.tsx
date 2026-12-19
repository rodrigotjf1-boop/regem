'use client';

import { useState } from 'react';
import { apiAdmissao, type MotivoDoEncerramento } from '@/lib/api-admissao';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { primeiroNome } from './textos';

// "ENCERRAR A ADMISSÃO" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Admissão", linhas 2530–2537): pede o
// motivo — e o detalhe no "Outro motivo", de 1 a 300 letras, como o servidor exige. Encerrada não volta: só com um
// "Contratar" novo.

const MOTIVOS: { v: MotivoDoEncerramento; rotulo: string }[] = [
  { v: 'desistiu', rotulo: 'Desistiu da vaga' },
  { v: 'sem_dados', rotulo: 'Não mandou os dados' },
  { v: 'aso_inapto', rotulo: 'Exame (ASO) inapto' },
  { v: 'outro', rotulo: 'Outro motivo' },
];

export function EncerrarAdmissao({ admissaoId, nome, aoFechar, aoEncerrada }: { admissaoId: string; nome: string; aoFechar: () => void; aoEncerrada: () => void }) {
  const [motivo, setMotivo] = useState<MotivoDoEncerramento | ''>('');
  const [detalhe, setDetalhe] = useState('');
  const [gravando, setGravando] = useState(false);
  const quem = primeiroNome(nome);
  const pronto = !!motivo && (motivo !== 'outro' || (detalhe.trim().length >= 1 && detalhe.trim().length <= 300));

  async function encerrar() {
    if (!motivo) return;
    setGravando(true);
    try {
      await apiAdmissao.encerrar(admissaoId, motivo, motivo === 'outro' ? detalhe.trim() : undefined);
      toast.success(`Admissão de ${quem} encerrada.`);
      aoEncerrada();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para encerrar a admissão. Tente de novo.');
    } finally {
      setGravando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Encerrar a admissão de ${quem}?`}
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" disabled={gravando || !pronto} onClick={() => void encerrar()}>
            {gravando ? 'Encerrando…' : 'Encerrar a admissão'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0">
          {quem} sai de Admissões e não entra mais em convocação. O link seguro deixa de valer. Para voltar, só com um &quot;Contratar&quot; novo.
        </p>
        <fieldset className="space-y-2">
          <legend className="mb-1 font-bold">Motivo</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MOTIVOS.map((m) => (
              <label
                key={m.v}
                htmlFor={`encerrar-motivo-${m.v}`}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 ${motivo === m.v ? 'border-primary bg-primary/10' : 'border-border'}`}
              >
                <input id={`encerrar-motivo-${m.v}`} type="radio" name="encerrar-motivo" className="h-4 w-4 flex-none" checked={motivo === m.v} onChange={() => setMotivo(m.v)} />
                {m.rotulo}
              </label>
            ))}
          </div>
        </fieldset>
        {motivo === 'outro' && (
          <div className="space-y-1">
            <Label htmlFor="encerrar-detalhe">Qual o motivo?</Label>
            <textarea
              id="encerrar-detalhe"
              className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-base"
              maxLength={300}
              value={detalhe}
              onChange={(e) => setDetalhe(e.target.value)}
            />
            <p className={`m-0 text-xs ${texto2}`}>{detalhe.trim().length} de 300 letras.</p>
          </div>
        )}
        <p className={`m-0 text-xs ${texto2}`}>Se o registro no eSocial já tiver saído, o desligamento fica com a contabilidade (CI-21).</p>
      </div>
    </Dialogo>
  );
}
