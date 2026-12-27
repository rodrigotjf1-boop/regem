'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface TipoNoCaixa {
  id: string;
  nome: string;
  pedeDescricao: boolean;
}

/**
 * "Para quê?" na sangria (protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1): um botão para cada tipo de Financeiro › Sangrias e gastos,
 * e o texto conforme o escolhido. Sem nenhum tipo cadastrado, fica só o motivo, como sempre foi.
 */
export function ParaQueASangria({ tipos, tipoId, aoEscolher, texto, aoEscrever, faltaEscolher }: {
  tipos: TipoNoCaixa[];
  tipoId: string | null;
  aoEscolher: (id: string) => void;
  texto: string;
  aoEscrever: (v: string) => void;
  /** Tentou confirmar sem escolher. */
  faltaEscolher: boolean;
}) {
  const obrigatorio = tipos.find((t) => t.id === tipoId)?.pedeDescricao === true;
  const [rotulo, exemplo] = !tipos.length
    ? ['Motivo (opcional)', 'Ex.: retirada para o cofre']
    : obrigatorio
      ? ['O que foi? (obrigatório neste tipo)', 'Ex.: 2 potes e 1 espátula']
      : ['Detalhe (opcional)', 'Ex.: tomate e alface'];
  return (
    <>
      {tipos.length > 0 && (
        <div role="group" aria-labelledby="caixa-mov-para-que" aria-describedby={faltaEscolher ? 'caixa-mov-falta-tipo' : undefined}>
          <p id="caixa-mov-para-que" className="mb-1 text-xs font-medium">Para quê?</p>
          <div className="flex flex-wrap gap-2">
            {tipos.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === tipoId}
                onClick={() => aoEscolher(t.id)}
                className={`min-h-11 max-w-full rounded-lg border px-3 py-1.5 text-left text-sm [overflow-wrap:anywhere] ${t.id === tipoId ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
              >
                {t.nome}
              </button>
            ))}
          </div>
          {faltaEscolher && <p id="caixa-mov-falta-tipo" role="alert" className="mt-1 text-xs font-bold text-destructive">Escolha para que é o dinheiro.</p>}
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="caixa-mov-descricao" className="text-xs">{rotulo}</Label>
        <Input id="caixa-mov-descricao" value={texto} onChange={(e) => aoEscrever(e.target.value)} placeholder={exemplo} aria-required={obrigatorio || undefined} />
      </div>
    </>
  );
}
