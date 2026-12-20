'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, type ValeACreditar, type ValesDosTurnos } from '@/lib/api-conta-do-dia';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { lerValorDigitado } from '@/lib/valor-digitado';

// "CREDITAR O VALE-TRANSPORTE ANTES DO TURNO" (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia",
// C:26–30; CI-5): uma faixa por turno aceito de quem pediu o vale. O Regem não paga o vale: a loja credita no cartão de
// transporte e marca aqui. Com a estimativa da ficha, vai o valor que a faixa mostra; sem ela, a tela pede o valor. A leitura é
// própria, com o seu erro e o "Tentar de novo" (V37): a lista de contas não espera por ela.

const MAXIMO_CENTAVOS = 20_000;

function ValeParaCreditar({ v, aoMarcado }: { v: ValeACreditar; aoMarcado: (id: string) => void }) {
  const [pedindo, setPedindo] = useState(false);
  const [valor, setValor] = useState('');
  const [erro, setErro] = useState('');
  const [gravando, setGravando] = useState(false);
  const campo = `vale-valor-${v.convocacaoId}`;

  async function marcar(centavos: number) {
    setGravando(true);
    setErro('');
    try {
      await apiContaDoDia.creditarVale(v.convocacaoId, centavos);
      toast.success('Vale-transporte marcado como creditado.');
      aoMarcado(v.convocacaoId);
      return;
    } catch (e) {
      const frase = e instanceof Error && e.message ? e.message : 'Não deu para marcar o vale. Tente de novo.';
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        toast.error(frase);
        aoMarcado(v.convocacaoId);
        return;
      }
      setErro(frase);
    }
    setGravando(false);
  }

  function marcarComValor() {
    const lido = lerValorDigitado(valor);
    const centavos = lido === null ? NaN : Math.round(lido * 100);
    if (!(centavos >= 1 && centavos <= MAXIMO_CENTAVOS)) {
      setErro('Informe o valor creditado, de R$ 0,01 a R$ 200,00.');
      return;
    }
    void marcar(centavos);
  }

  return (
    <Faixa tom="info" titulo="Creditar o vale-transporte antes do turno">
      <span className="block">{v.texto}</span>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {pedindo && (
          <div className="min-w-0 space-y-1">
            <Label htmlFor={campo}>Valor creditado (R$)</Label>
            <Input
              id={campo}
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              value={valor}
              disabled={gravando}
              aria-invalid={!!erro}
              onChange={(e) => {
                setValor(e.target.value);
                setErro('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && marcarComValor()}
              placeholder="10,00"
              className="w-36 min-w-0"
            />
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={gravando}
          aria-label={`Marcar como creditado: ${v.nome}, ${v.dia}`}
          onClick={() => (pedindo ? marcarComValor() : v.valorCentavos === null ? setPedindo(true) : void marcar(v.valorCentavos))}
        >
          {gravando ? 'Marcando…' : 'Marcar como creditado'}
        </Button>
      </div>
      {erro && (
        <p className="m-0 mt-1 break-words font-semibold text-destructive" role="alert">
          {erro}
        </p>
      )}
    </Faixa>
  );
}

export function FaixaDoVale() {
  const [vales, setVales] = useState<ValesDosTurnos | null>(null);
  const [erro, setErro] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    void ler(
      () => apiContaDoDia.vales(),
      (v) => {
        setVales(v);
        setErro(false);
      },
      () => setErro(true),
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // O turno marcado sai da faixa na hora (o "creditado" escrito vem da releitura): se ela falhar, o botão não volta.
  const marcado = (id: string) => {
    setVales((v) => v && { ...v, aCreditar: v.aCreditar.filter((x) => x.convocacaoId !== id) });
    carregar();
  };

  if (!erro && !vales?.aCreditar.length && !vales?.creditados.length) return null;
  return (
    <div className="space-y-2" data-faixa-do-vale>
      {erro && (
        <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não deu para ler os vales-transporte dos turnos.</span>
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        </Card>
      )}
      {vales?.aCreditar.map((v) => (
        <ValeParaCreditar key={`creditar-${v.convocacaoId}`} v={v} aoMarcado={marcado} />
      ))}
      {vales?.creditados.map((v) => (
        <Faixa key={`creditado-${v.convocacaoId}`} tom="ok" titulo="Vale-transporte creditado">
          {v.texto}
        </Faixa>
      ))}
    </div>
  );
}
