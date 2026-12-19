'use client';

import { useId, useState } from 'react';
import type { EventoDoEsocial } from '@/lib/api-esocial';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { FORMA_DO_RECIBO } from './estado-do-registro';

// "LANÇAR O RECIBO" (protótipo, aba "eSocial", o estado "Com a contabilidade"): o número que a contabilidade mandou depois de
// enviar. A forma se confere aqui e de novo no servidor (o mesmo padrão); quem lança confere o número com o recibo dela. O
// servidor grava quem conferiu; a repetição do mesmo número devolve o gravado, e outro número para o mesmo registro é recusado.

export function ReciboAMao({
  nome,
  aceitos,
  ocupado,
  aoLancar,
  aoBaixar,
}: {
  nome: string;
  /** Os registros que já têm recibo (saem da escolha). */
  aceitos: EventoDoEsocial[];
  ocupado: boolean;
  /** `true` = lançado (o campo limpa). */
  aoLancar: (evento: EventoDoEsocial, recibo: string) => Promise<boolean>;
  aoBaixar: () => void;
}) {
  const idRecibo = useId();
  const idErro = useId();
  const idQual = useId();
  const opcoes = (['S-2200', 'S-2190'] as const).filter((e) => !aceitos.includes(e));
  const [evento, setEvento] = useState<EventoDoEsocial>(opcoes[0] ?? 'S-2200');
  const [recibo, setRecibo] = useState('');
  const [erro, setErro] = useState('');

  async function lancar() {
    const r = recibo.trim();
    if (!FORMA_DO_RECIBO.test(r)) {
      setErro('O número do recibo do eSocial tem 23 caracteres, na forma 1.1.0000000000000000000. Confira com o recibo da contabilidade.');
      return;
    }
    setErro('');
    if (await aoLancar(evento, r)) setRecibo('');
  }

  if (!opcoes.length) return null;
  const escolhido = opcoes.includes(evento as (typeof opcoes)[number]) ? evento : opcoes[0];

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor={idRecibo} className="text-sm font-semibold">
          Número do recibo do eSocial
        </label>
        <Input
          id={idRecibo}
          className="max-w-xs font-mono"
          value={recibo}
          inputMode="decimal"
          autoComplete="off"
          maxLength={40}
          placeholder="1.1.0000000000000000000"
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? idErro : undefined}
          onChange={(e) => setRecibo(e.target.value)}
        />
        {erro && (
          <p id={idErro} className="m-0 text-xs font-semibold text-destructive">
            {erro}
          </p>
        )}
      </div>
      {opcoes.length > 1 && (
        <fieldset className="m-0 space-y-1 border-0 p-0" aria-describedby={idQual}>
          <legend className="text-sm font-semibold">Qual registro</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {opcoes.map((e) => (
              <label key={e} className="inline-flex min-h-10 items-center gap-2 text-sm">
                <input type="radio" name={`${idRecibo}-qual`} value={e} checked={escolhido === e} onChange={() => setEvento(e)} className="h-4 w-4 accent-primary" />
                {e === 'S-2200' ? 'A admissão (S-2200)' : 'O registro preliminar (S-2190)'}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p id={idQual} className={`m-0 text-xs ${texto2}`}>
        Quem lança confere o número com o recibo da contabilidade.
        {opcoes.length === 1 && ` Vai como ${opcoes[0] === 'S-2200' ? 'a admissão (S-2200)' : 'o registro preliminar (S-2190)'}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={ocupado || !recibo.trim()} onClick={() => void lancar()}>
          Lançar o recibo
        </Button>
        {/* Rótulo comprido: quebra a linha no estreito (em 320 px ele passava 8 px da janela, roteiro contratacao-admissoes). */}
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={ocupado} onClick={aoBaixar}>
          Baixar os dados para a contabilidade
        </Button>
      </div>
      <p className={`m-0 text-xs ${texto2}`}>O arquivo leva o CPF de {nome} inteiro, para a contabilidade: guarde-o só enquanto ela precisar.</p>
    </div>
  );
}
