'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { handleApiError } from '@/lib/api';
import { apiAlimentos } from '@/lib/api-alimentos';
import { comoEsta, testeMandado, type PacoteDaEntrega } from '@/lib/pacote-da-entrega';
import { toast } from '@/lib/toast';

// O PACOTE DA ENTREGA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-9): a frase do consumo imediato, o que o pacote contém e o
// lacre. Aqui se vê como sai e se imprime um teste; quem liga é Configurações › Cozinha e alimentos, loja por loja.

const FALHA = 'Não consegui ler o pacote da entrega agora.';

export function CartaoDoPacote() {
  const { l, carregar } = useLeitura(apiAlimentos.pacote, 0, FALHA);
  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 tabIndex={-1} className="font-display text-lg font-bold outline-none">
        O pacote da entrega
      </h2>
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && <DoPacote d={l.v} />}
    </Card>
  );
}

function DoPacote({ d }: { d: PacoteDaEntrega }) {
  const campo = useId();
  const [lojaId, setLojaId] = useState(d.lojas[0]?.id ?? '');
  const [mandando, setMandando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const loja = d.lojas.find((l) => l.id === lojaId) ?? d.lojas[0];

  const testar = async () => {
    if (!loja || mandando) return;
    setMandando(true);
    setAviso(null);
    try {
      const r = await apiAlimentos.testarPacote(loja.id);
      toast.success(testeMandado(r));
      setAviso(r.aviso);
    } catch (e) {
      setAviso(handleApiError(e, 'Não consegui mandar o teste agora. Tente de novo.'));
    } finally {
      setMandando(false);
    }
  };
  return (
    <>
      <p className="break-words">{d.regra.texto}</p>
      <figure className="mx-auto w-full max-w-xs rounded-md border border-dashed border-input bg-background p-3">
        <figcaption className="sr-only">Como sai no papel</figcaption>
        <b className="block break-words">
          {d.exemplo.titulo} · {d.exemplo.loja}
        </b>
        {d.exemplo.pratos.length > 0 && <span className="block break-words">{d.exemplo.pratos.join(' · ')}</span>}
        <span className="mt-1 block space-y-0.5 border-t border-border pt-1">
          {d.exemplo.linhas.map((linha, i) => (
            <span key={i} className="block break-words">
              {linha}
            </span>
          ))}
        </span>
      </figure>
      {d.lojas.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor={campo}>Loja</Label>
          <Select
            id={campo}
            value={loja?.id}
            disabled={mandando}
            onChange={(e) => {
              setLojaId(e.target.value);
              setAviso(null);
            }}
          >
            {d.lojas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      {loja && (
        <>
          <p className="break-words font-semibold">{comoEsta(loja)}</p>
          <div className="flex flex-wrap gap-2">
            {d.podeMudar && (
              <Link
                href={`/config/cozinha?loja=${encodeURIComponent(loja.id)}`}
                className={buttonVariants({ variant: d.regra.obrigatoria && !loja.ligada ? 'default' : 'outline', size: 'sm' })}
              >
                {d.regra.obrigatoria && !loja.ligada ? 'Ligar a frase' : 'Ver o ajuste'}
              </Link>
            )}
            <Button type="button" size="sm" variant="outline" disabled={mandando} onClick={() => void testar()}>
              {mandando ? 'Mandando…' : 'Imprimir um teste'}
            </Button>
          </div>
          {!d.podeMudar && <p className={texto2}>Quem liga a frase é o gerente ou o presidente, em Configurações › Cozinha e alimentos.</p>}
          {aviso && (
            <Faixa tom="aviso" aoVivo>
              {aviso}
            </Faixa>
          )}
        </>
      )}
      {d.regra.fontes.map((f) => (
        <p key={f} className={`break-words text-xs ${texto2}`}>
          {f}
        </p>
      ))}
    </>
  );
}
