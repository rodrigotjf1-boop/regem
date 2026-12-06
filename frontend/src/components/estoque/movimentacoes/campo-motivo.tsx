'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

export type ValorDoMotivo = { escolha: string; outro: string };
export const MOTIVO_VAZIO: ValorDoMotivo = { escolha: '', outro: '' };

/** O motivo que vai ao servidor: o escolhido, ou o escrito em "Outro". Vazio = nenhum ainda. */
export function motivoDe(v: ValorDoMotivo): string {
  return (v.escolha === 'outro' ? v.outro : v.escolha).trim();
}

/** O motivo da correção: os mais comuns prontos e "Outro (escrever)". Vai para o histórico da linha e para a auditoria. */
export function CampoMotivo({
  id,
  opcoes,
  valor,
  aoMudar,
}: {
  id: string;
  opcoes: string[];
  valor: ValorDoMotivo;
  aoMudar: (v: ValorDoMotivo) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`${id}-motivo`}>Motivo</Label>
        <Select id={`${id}-motivo`} value={valor.escolha} onChange={(e) => aoMudar({ ...valor, escolha: e.target.value })}>
          <option value="">Escolha o motivo</option>
          {opcoes.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          <option value="outro">Outro (escrever)</option>
        </Select>
      </div>
      {valor.escolha === 'outro' && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-motivo-outro`}>Escreva o motivo</Label>
          <Input
            id={`${id}-motivo-outro`}
            value={valor.outro}
            maxLength={200}
            onChange={(e) => aoMudar({ ...valor, outro: e.target.value })}
            placeholder="Pelo menos 3 letras"
          />
        </div>
      )}
    </div>
  );
}
