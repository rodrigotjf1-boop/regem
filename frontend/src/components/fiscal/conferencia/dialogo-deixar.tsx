'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import type { Visto } from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';
import { Faixa } from './faixa';
import { useEnvio } from './use-envio';

type Comum = { produto: Visto & { nome: string }; explicacao: string | null; aoFechar: () => void; aoMudar: () => void; voltarPara: string };

/** "Deixar como está?": o produto sai da lista com o motivo de quem decidiu, e volta se alguém mudar o código dele. */
export function DialogoDeixar({ produto, explicacao, aoFechar, aoMudar, voltarPara }: Comum) {
  const [p] = useState(produto);
  const [motivo, setMotivo] = useState('');
  const envio = useEnvio(aoMudar, aoFechar);
  const pronto = motivo.trim().length >= 3 && !envio.enviando;
  return (
    <Dialogo
      titulo="Deixar como está?"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button
            type="button"
            disabled={!pronto}
            onClick={() =>
              void envio.enviar(() => apiConferenciaFiscal.naoSeAplica(p, motivo.trim()), {
                avisar: (r) => toast.success(r.mensagem),
                aoDarCerto: aoFechar,
              })
            }
          >
            {envio.enviando ? 'Guardando…' : 'Deixar como está'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          <b className="block">{p.nome}</b>
          {explicacao}
        </p>
        <div className="space-y-1">
          <Label htmlFor="deixar-motivo">Por quê?</Label>
          <Input
            id="deixar-motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            maxLength={500}
            autoComplete="off"
            placeholder="Por exemplo: o contador pediu para manter"
            data-foco-inicial
          />
        </div>
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}

/** "Voltar a conferir {produto}?": desfaz o "não se aplica". */
export function DialogoVoltar({ produto, explicacao, aoFechar, aoMudar, voltarPara }: Comum) {
  const [p] = useState(produto);
  const envio = useEnvio(aoMudar, aoFechar);
  return (
    <Dialogo
      titulo={`Voltar a conferir ${p.nome}?`}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button
            type="button"
            disabled={envio.enviando}
            onClick={() => void envio.enviar(() => apiConferenciaFiscal.voltar(p), { avisar: (r) => toast.success(r.mensagem), aoDarCerto: aoFechar })}
          >
            {envio.enviando ? 'Guardando…' : 'Voltar a conferir'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {explicacao && <p>{explicacao}</p>}
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}
