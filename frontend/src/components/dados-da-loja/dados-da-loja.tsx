'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Partes } from '@/components/ui/partes';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { AjustesDosDados } from './ajustes-dos-dados';
import { Pedidos } from './pedidos';

// CONFIGURAÇÕES › DADOS E CÂMERAS (protótipo `mockups/regem-dados-da-loja.html`). A barra mostra só as partes que já existem: as próximas (câmeras, o que
// a loja guarda, quando vaza) entram em `PARTES`, cada uma com a peça dela.

const PARTES = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'ajustes', label: 'Ajustes' },
] as const;
type Qual = (typeof PARTES)[number]['key'];

export function DadosDaLoja({ presidente }: { presidente: boolean }) {
  const [parte, setParte] = useState<Qual>('pedidos');
  const [pendentes, setPendentes] = useState(0);
  const [indo, setIndo] = useState<Qual | null>(null);
  const irPara = (p: Qual) => {
    setIndo(null);
    setPendentes(0);
    setParte(p);
  };

  return (
    <div className="space-y-5">
      <Partes partes={[...PARTES]} ativa={parte} aoEscolher={(p) => (p === parte ? undefined : pendentes ? setIndo(p) : irPara(p))} rotulo="Partes de Dados e câmeras" />
      {parte === 'pedidos' && <Pedidos />}
      {parte === 'ajustes' &&
        (presidente ? (
          <AjustesDosDados aoMudarPendentes={setPendentes} />
        ) : (
          <Faixa tom="info" titulo="Estes ajustes são do presidente">
            Você tem o botão &quot;Alguém pediu&quot;, em Pedidos.
          </Faixa>
        ))}
      {indo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setIndo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setIndo(null)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={() => irPara(indo)}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">{pendentes === 1 ? 'Uma alteração ainda não foi salva e se perde.' : `${pendentes} alterações ainda não foram salvas e se perdem.`}</p>
        </Dialogo>
      )}
    </div>
  );
}
