'use client';

import { useId, useState } from 'react';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { handleApiError } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { emReais } from '@/lib/conciliacao';
import type { LimiteDoPresidente } from '@/lib/problemas';
import { toast } from '@/lib/toast';

// QUANTO A LOJA PODE DAR (RC-11): só o presidente, com o PIN de aprovação. Na primeira vez a janela abre com uma sugestão, que não vale nada antes
// de ele guardar.

const ate = (centavos: number) => `Até ${emReais(centavos)}`;
const aCada = (dias: number) => `1 a cada ${dias} dias`;

export function LimiteDaDesculpa({
  l,
  varias,
  voltarPara,
  aoFechar,
  aoGravar,
  aoReler,
}: {
  l: LimiteDoPresidente;
  /** A empresa tem mais de uma loja: o do dia vale em cada uma, e o do mês, nelas todas. */
  varias: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: () => void;
  aoReler: () => void;
}) {
  const id = useId();
  const pin = usePin(apiProblemas.pin);
  const envio = useEnvio(pin);
  // A janela guarda o que ela mostrou ao abrir: a releitura de trás não troca a escolha da pessoa.
  const [versao] = useState(l.versao);
  const [v, setV] = useState(() => {
    const { caso, diasPorCliente, dia, mes } = l.valores ?? l.sugerido;
    return { caso, diasPorCliente, dia, mes };
  });
  const enviar = () => {
    if (!pin.completo) return;
    void envio.mandar(
      { ...v, versao },
      () => apiProblemas.limite({ ...v, versao, pin: pin.pin }),
      () => {
        toast.success('Guardado. O brinde já entra nas próximas desculpas.');
        aoGravar();
      },
      (e) => {
        if (e.code !== 'AJUSTE_MUDOU') return false;
        toast.error(handleApiError(e, 'Os ajustes mudaram enquanto você escolhia.'), 9000);
        aoReler();
        aoFechar();
        return true;
      },
    );
  };
  const campos: { k: keyof typeof v; rotulo: string; escrito: (n: number) => string }[] = [
    { k: 'caso', rotulo: 'Por problema', escrito: ate },
    { k: 'diasPorCliente', rotulo: 'Por cliente', escrito: aCada },
    { k: 'dia', rotulo: varias ? 'Por dia, em cada loja' : 'Por dia', escrito: ate },
    { k: 'mes', rotulo: varias ? 'Por mês, em todas as lojas' : 'Por mês', escrito: ate },
  ];

  return (
    <QuadroDoEnvio titulo="Quanto a loja pode dar" confirmar="Guardar o limite" pronto={pin.completo} voltarPara={voltarPara} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {campos.map(({ k, rotulo, escrito }, i) => (
          <div key={k} className="min-w-0 space-y-1">
            <Label htmlFor={`${id}-${k}`}>{rotulo}</Label>
            <Select id={`${id}-${k}`} value={v[k]} onChange={(e) => setV((antes) => ({ ...antes, [k]: Number(e.target.value) }))} {...(i === 0 ? { 'data-foco-inicial': true } : {})}>
              {[...new Set([...l.opcoes[k], v[k]])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {escrito(n)}
                  </option>
                ))}
            </Select>
          </div>
        ))}
      </div>
      <p className={`break-words ${texto2}`}>Conta o preço do cardápio. Passou do limite, sai só a desculpa.</p>
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Mudar o limite" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}
