'use client';

import { useId, useState } from 'react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { conferirGrau, grau, lerGrau, limparGrau, noCampo, trocarOSinal, type TipoDeEquipamento } from '@/lib/cozinha';

// O NÚMERO DO VISOR: o campo e a pergunta do que parece engano. O freezer que marca 18 °C pode ter parado, ou a pessoa esqueceu o sinal de
// menos: quem sabe é ela, que está na frente do visor. Enquanto a pergunta não tem resposta, a medida não vai.

type Pergunta = { code: string; message: string };

/** `tipo` nulo = a comida que está esfriando, que não tem o que perguntar. */
export function useGrau(tipo: TipoDeEquipamento | null, inicial = '') {
  const [texto, setTexto] = useState(inicial);
  /** O texto que a pessoa confirmou: se ela escrever outro número, a pergunta volta. */
  const [certo, setCerto] = useState<string | null>(null);
  /** O servidor também pergunta: o cadastro do equipamento pode ter mudado depois que a tela abriu. */
  const [doServidor, setDoServidor] = useState<(Pergunta & { texto: string }) | null>(null);
  const confirmado = certo !== null && certo === texto;
  const lida = conferirGrau(tipo, texto, confirmado);
  const recusa = 'recusa' in lida ? lida.recusa : null;
  const pergunta: Pergunta | null = recusa?.confirmavel ? recusa : !recusa && !confirmado && doServidor?.texto === texto ? doServidor : null;
  return {
    texto,
    setTexto,
    confirmado,
    /** O número que pode ir; nulo = em branco, incompleto ou com a pergunta em aberto. */
    valor: 'valor' in lida && !pergunta ? lida.valor : null,
    pergunta,
    impossivel: recusa?.code === 'GRAU_IMPOSSIVEL' ? recusa.message : null,
    confirmar: () => setCerto(texto),
    /** A recusa que é uma pergunta fica no campo. Falso = a recusa é outra. */
    perguntou(e: unknown): boolean {
      if (!(e instanceof ApiError) || !(e.details as { confirmavel?: unknown } | undefined)?.confirmavel) return false;
      setDoServidor({ texto, code: e.code ?? '', message: e.message });
      return true;
    },
  };
}
export type CampoDoGrau = ReturnType<typeof useGrau>;

export function CampoDoVisor({ campo, rotulo, exemplo, children }: { campo: CampoDoGrau; rotulo: string; exemplo: string; children?: React.ReactNode }) {
  const id = useId();
  const { texto, pergunta, impossivel } = campo;
  const escrito = lerGrau(texto);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          data-foco-inicial
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          className="min-w-0 flex-1 font-mono text-lg"
          value={texto}
          placeholder={`Exemplo: ${exemplo}`}
          onChange={(e) => campo.setTexto(limparGrau(e.target.value))}
        />
        {/* O teclado de números do celular não tem o sinal de menos. */}
        <Button type="button" variant="outline" className="font-mono text-lg" aria-label="Trocar o sinal: menos ou mais" onClick={() => campo.setTexto(trocarOSinal(texto))}>
          +/−
        </Button>
      </div>
      <div aria-live="polite">
        {pergunta ? (
          <Faixa tom="aviso">
            <span className="block">{pergunta.message}</span>
            <span className="mt-2 flex flex-wrap gap-2">
              {pergunta.code === 'GRAU_SEM_SINAL' && escrito !== null && (
                <Button type="button" size="sm" onClick={() => campo.setTexto(noCampo(-escrito))}>
                  É {grau(-escrito)}
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={campo.confirmar}>
                {escrito === null ? 'É isso mesmo' : `É ${grau(escrito)} mesmo`}
              </Button>
            </span>
          </Faixa>
        ) : impossivel ? (
          <Faixa tom="aviso">{impossivel}</Faixa>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
