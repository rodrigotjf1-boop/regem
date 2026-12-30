'use client';

import { useId } from 'react';
import { faltaNaGuia, limparLinha, limparPix, mesesDaGuia, type ComGuia, type FormularioDaGuia } from '@/lib/agenda-obrigacoes';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { AREA_DE_TEXTO } from '../contas/pecas';

// OS CAMPOS DE UMA GUIA, para a pessoa conferir ou preencher: os mesmos em "Enviar a guia" e na que o escritório mandou pela página dele. Embaixo, o que ainda falta.

export function CamposDaGuia({ f, opcoes, hoje, aoMudar }: {
  f: FormularioDaGuia;
  /** As obrigações de que a guia pode ser. */
  opcoes: readonly ComGuia[];
  hoje: string;
  aoMudar: (campos: Partial<FormularioDaGuia>) => void;
}) {
  const id = useId();
  const falta = faltaNaGuia(f);
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={`${id}-qual`}>De qual obrigação é</Label>
        <Select id={`${id}-qual`} value={f.obrigacaoId} onChange={(e) => aoMudar({ obrigacaoId: e.target.value })}>
          <option value="">Escolha</option>
          {opcoes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome} ({c.escopo})
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-mes`}>O mês que a guia diz</Label>
          <Select id={`${id}-mes`} value={f.mes} onChange={(e) => aoMudar({ mes: e.target.value })}>
            <option value="">Não está na guia</option>
            {mesesDaGuia(hoje, f.mes).map((m) => (
              <option key={m.v} value={m.v}>
                {m.rotulo}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-vence`}>Vence em</Label>
          <Input id={`${id}-vence`} type="date" value={f.vencimento} onChange={(e) => aoMudar({ vencimento: e.target.value })} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-valor`}>Valor</Label>
          <InputMoeda id={`${id}-valor`} value={f.valor} onChange={(valor) => aoMudar({ valor })} />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={`${id}-cnpj`}>CNPJ da empresa na guia</Label>
          <Input id={`${id}-cnpj`} value={f.documento} maxLength={20} autoComplete="off" onChange={(e) => aoMudar({ documento: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-quem`}>Quem recebe</Label>
        <Input id={`${id}-quem`} value={f.quemRecebe} maxLength={80} autoComplete="off" onChange={(e) => aoMudar({ quemRecebe: e.target.value })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-linha`}>Código de barras</Label>
        <textarea
          id={`${id}-linha`}
          value={f.linha}
          rows={2}
          inputMode="numeric"
          autoComplete="off"
          onChange={(e) => aoMudar({ linha: limparLinha(e.target.value) })}
          className={`${AREA_DE_TEXTO} font-mono`}
          aria-describedby={`${id}-linha-dica`}
        />
        <p id={`${id}-linha-dica`} className={`text-xs ${texto2}`}>
          Os números de cima das barras. O FGTS não tem: ele só se paga por Pix.
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-pix`}>Pix copia e cola</Label>
        <textarea id={`${id}-pix`} value={f.pix} rows={3} autoComplete="off" onChange={(e) => aoMudar({ pix: limparPix(e.target.value) })} className={`${AREA_DE_TEXTO} break-all font-mono`} />
      </div>
      {falta && <p className={`text-xs ${texto2}`}>{falta}</p>}
    </>
  );
}
