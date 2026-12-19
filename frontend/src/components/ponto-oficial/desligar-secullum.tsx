'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { Sigla } from './sigla';

// "DESLIGAR A SECULLUM?" (PS-5; protótipo `mockups/regem-ponto-secullum.html`, aba "Ligar a Secullum", situação "Desligar"):
// a senha guardada sai na hora; o que já foi lido fica para consulta por 70 dias (a limpeza diária do servidor tira as cópias
// depois disso); e o presidente escolhe o terminal de ponto do Regem nessas lojas — o padrão é continuar sem marcar.

const ESCOLHAS: { volta: boolean; titulo: string; texto: React.ReactNode }[] = [
  { volta: false, titulo: 'Continua sem marcar', texto: 'O ponto oficial segue na Secullum. Recomendado.' },
  {
    volta: true,
    titulo: 'Volta a marcar',
    texto: (
      <>
        Só se a loja deixou a Secullum. O terminal do Regem não é <Sigla>REP-P</Sigla> nem <Sigla>REP-C</Sigla>.
      </>
    ),
  },
];

export function DesligarSecullum({ lojas, aoFechar, aoConcluir }: { lojas: string; aoFechar: () => void; aoConcluir: (mensagem: string) => void }) {
  const [volta, setVolta] = useState(false);
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');

  async function desligar() {
    if (indo) return;
    setErro('');
    setIndo(true);
    try {
      await apiPontoOficial.desligar(volta);
      // O servidor desliga o Terminal de Ponto nessas lojas no "continua sem marcar" (PS-5); religar é pela Visão C&O.
      aoConcluir(
        volta
          ? 'Secullum desligada. O terminal do Regem volta a marcar nestas lojas.'
          : 'Secullum desligada. O terminal do Regem continua sem marcar; para religar: Visão C&O › Módulos do produto › Terminal de Ponto.',
      );
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não consegui desligar agora.');
      setIndo(false);
    }
  }

  return (
    <Dialogo
      titulo="Desligar a Secullum?"
      aoFechar={aoFechar}
      alerta
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={indo}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" onClick={desligar} disabled={indo}>
            {indo ? 'Desligando…' : 'Desligar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p>
          O Regem para de ler o ponto {lojas ? `das lojas ${lojas}` : 'das lojas ligadas'}, e a senha guardada é apagada na hora. O que já foi
          lido fica para consulta por 70 dias. Na Secullum, nada muda: o ponto oficial continua lá.
        </p>
        <fieldset className="space-y-2">
          <legend className="font-bold">E o terminal de ponto do Regem nestas lojas?</legend>
          {ESCOLHAS.map((o) => {
            const id = `desligar-terminal-${o.volta ? 'volta' : 'sem'}`;
            return (
              <label
                key={id}
                htmlFor={id}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-md border px-3 py-2 ${volta === o.volta ? 'border-foreground bg-secondary' : 'border-input'}`}
              >
                <input
                  id={id}
                  type="radio"
                  name="desligar-terminal"
                  className="mt-1 h-4 w-4 flex-none accent-[hsl(var(--primary))]"
                  checked={volta === o.volta}
                  disabled={indo}
                  onChange={() => setVolta(o.volta)}
                />
                <span className="min-w-0">
                  <b className="block">{o.titulo}</b>
                  <span className={texto2}>{o.texto}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2.5 text-foreground">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
