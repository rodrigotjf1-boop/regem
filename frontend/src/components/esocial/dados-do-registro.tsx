'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { somarDias } from '@/lib/dia-especial';
import { hojeNaLoja } from '@/lib/hoje-na-loja';

// "INFORMAR A MATRÍCULA" (protótipo, aba "eSocial", o item "Matrícula · a contabilidade informa"): a matrícula que a
// contabilidade deu e a data de início do contrato. Vai só o que mudou (V16). As regras são as do servidor (`gravarDados`): a
// matrícula de 1 a 30 caracteres, única entre as admissões vivas da empresa; a data de início com o seletor nativo, entre 30
// dias atrás e um ano à frente (no dia da loja). Depois de enviado ao eSocial, nenhuma das duas muda (o servidor recusa).

export function DadosDoRegistro({
  matricula,
  dataInicio,
  aoFechar,
  aoGravar,
}: {
  matricula: string | null;
  dataInicio: string | null;
  aoFechar: () => void;
  /** `true` = gravado (o diálogo fecha). */
  aoGravar: (mudanca: { matricula?: string; dataInicio?: string }) => Promise<boolean>;
}) {
  const idMatricula = useId();
  const idData = useId();
  const idErro = useId();
  const [m, setM] = useState(matricula ?? '');
  const [data, setData] = useState(dataInicio ?? '');
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const hoje = hojeNaLoja();
  const min = somarDias(hoje, -30);
  const max = somarDias(hoje, 365);

  const mudanca: { matricula?: string; dataInicio?: string } = {};
  if (m.trim() && m.trim() !== (matricula ?? '')) mudanca.matricula = m.trim();
  if (data && data !== (dataInicio ?? '')) mudanca.dataInicio = data;
  const nada = !Object.keys(mudanca).length;

  async function gravar() {
    if (mudanca.dataInicio && (mudanca.dataInicio < min || mudanca.dataInicio > max)) {
      setErro('A data de início fica entre 30 dias atrás e um ano à frente.');
      return;
    }
    setErro('');
    setGravando(true);
    const ok = await aoGravar(mudanca);
    setGravando(false);
    if (ok) aoFechar();
  }

  return (
    <Dialogo
      titulo="Matrícula e data de início"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={nada || gravando} onClick={() => void gravar()}>
            {gravando ? 'Gravando…' : 'Gravar'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0">A contabilidade informa a matrícula. Depois de enviado ao eSocial, a matrícula e a data só mudam por uma correção, com ela.</p>
        <div className="space-y-1">
          <label htmlFor={idMatricula} className="font-semibold">
            Matrícula
          </label>
          <Input id={idMatricula} className="max-w-xs font-mono" value={m} maxLength={30} autoComplete="off" onChange={(e) => setM(e.target.value)} data-foco-inicial />
        </div>
        <div className="space-y-1">
          <label htmlFor={idData} className="font-semibold">
            Data de início (a do contrato)
          </label>
          <Input
            id={idData}
            type="date"
            className="max-w-xs"
            value={data}
            min={min}
            max={max}
            aria-invalid={erro ? true : undefined}
            aria-describedby={erro ? idErro : undefined}
            onChange={(e) => setData(e.target.value)}
          />
          {erro ? (
            <p id={idErro} className="m-0 text-xs font-semibold text-destructive">
              {erro}
            </p>
          ) : (
            <p className={`m-0 text-xs ${texto2}`}>Entre 30 dias atrás e um ano à frente.</p>
          )}
        </div>
      </div>
    </Dialogo>
  );
}
