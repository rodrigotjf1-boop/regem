'use client';

import { useId, useState } from 'react';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { emFrase, type Comida, type DestinoDaComida, type EsfriamentoNaTela } from '@/lib/cozinha';
import { toast } from '@/lib/toast';
import { useAberto, useDecisao, type ComidaDe } from './ganchos';
import { RegraComFonte } from './pecas';

// O QUE FOI FEITO COM A COMIDA (SA-6): o Regem diz o que a regra manda e anota o que a pessoa decidiu. Ele não manda usar nem jogar nada
// fora, e não diz que a comida está boa.

export function OQueFoiFeito({ comida, de, feito, aoMudar, aoAnotar }: { comida: Comida; de: ComidaDe; feito: string | null; aoMudar: () => void; aoAnotar?: () => void }) {
  const campo = useId();
  const [nota, setNota] = useState('');
  const [erro, setErro] = useState('');
  const aberto = useAberto();
  const { enviando, decidir } = useDecisao('tela', de);

  async function anotar(destino?: DestinoDaComida) {
    const escrito = nota.trim();
    if (enviando) return;
    if (escrito.length === 1) return setErro('Escreva o que foi feito com pelo menos 2 letras, ou deixe em branco.');
    setErro('');
    const r = await decidir({ destino, nota: escrito });
    if (!r) return;
    if ('motivo' in r) {
      if (r.releia) aoMudar();
      if (aberto.current) setErro(r.motivo);
      else toast.error(r.motivo, 9000);
      return;
    }
    toast.success(r.texto);
    aoMudar();
    if (!aberto.current) return;
    setNota('');
    aoAnotar?.();
  }

  return (
    <div className="space-y-3 text-sm">
      <RegraComFonte regra={comida.regra} />
      <p className="break-words">{comida.quemDecide}</p>
      {feito && (
        <Faixa tom="neutro" aoVivo titulo="Já anotado">
          {feito}
        </Faixa>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label="O que foi feito com a comida">
        {comida.destinos.map((d) => (
          <Button key={d.id} type="button" size="sm" variant="outline" disabled={!!enviando} onClick={() => void anotar(d.id as DestinoDaComida)}>
            {enviando === d.id ? 'Um instante…' : d.nome}
          </Button>
        ))}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campo}>O que mais foi feito (opcional)</Label>
        <div className="flex flex-wrap gap-2">
          <Input id={campo} className="min-w-0 flex-1 basis-52" maxLength={200} autoComplete="off" value={nota} placeholder="Exemplo: passei para a outra geladeira" onChange={(e) => setNota(e.target.value)} />
          <Button type="button" variant="outline" disabled={nota.trim().length < 2 || !!enviando} onClick={() => void anotar()}>
            {enviando === 'nota' ? 'Um instante…' : 'Anotar'}
          </Button>
        </div>
      </div>
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
    </div>
  );
}

/** A comida que passou do tempo de esfriar fica na lista até alguém dizer o que fez. */
export function DialogoDaComida({ x, comida, aoFechar, aoMudar }: { x: EsfriamentoNaTela; comida: Comida; aoFechar: () => void; aoMudar: () => void }) {
  return (
    <Dialogo
      titulo={`O que foi feito: ${emFrase(x.nome)}`}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <div className="space-y-3">
        <Faixa tom="critico" titulo={x.resta}>
          {`${x.alvo}. ${x.texto}`}
        </Faixa>
        <OQueFoiFeito comida={comida} de={{ esfriamentoId: x.id }} feito={null} aoMudar={aoMudar} aoAnotar={aoFechar} />
      </div>
    </Dialogo>
  );
}
