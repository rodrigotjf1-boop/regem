'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Partes } from '@/components/ui/partes';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { AjustesDosDados } from './ajustes-dos-dados';
import { Cameras } from './cameras';
import { Folha } from './folha';
import { Pedidos } from './pedidos';

// CONFIGURAÇÕES › DADOS E CÂMERAS (protótipo `mockups/regem-dados-da-loja.html`). A barra mostra só as partes que já existem: a próxima (quando vaza)
// entra em `PARTES`, com a peça dela.

const PARTES = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'cameras', label: 'Câmeras' },
  { key: 'guarda', label: 'O que a loja guarda' },
  { key: 'ajustes', label: 'Ajustes' },
] as const;
type Qual = (typeof PARTES)[number]['key'];
const ehParte = (v: string | null): v is Qual => PARTES.some((p) => p.key === v);

export function DadosDaLoja({ presidente }: { presidente: boolean }) {
  const [parte, setParte] = useState<Qual>('pedidos');
  const [pendentes, setPendentes] = useState(0);
  const [indo, setIndo] = useState<Qual | null>(null);
  // O aviso do Mister abre a parte dele: `/dados-da-loja?parte=cameras`.
  useEffect(() => {
    const pedida = new URLSearchParams(window.location.search).get('parte');
    if (ehParte(pedida)) setParte(pedida);
  }, []);
  const irPara = (p: Qual) => {
    setIndo(null);
    setPendentes(0);
    setParte(p);
    if (new URLSearchParams(window.location.search).has('parte')) window.history.replaceState(null, '', window.location.pathname);
  };

  return (
    <div className="space-y-5">
      <Partes partes={[...PARTES]} ativa={parte} aoEscolher={(p) => (p === parte ? undefined : pendentes ? setIndo(p) : irPara(p))} rotulo="Partes de Dados e câmeras" />
      {parte === 'pedidos' && <Pedidos aoIrParaCameras={() => irPara('cameras')} />}
      {parte === 'cameras' && <Cameras />}
      {parte === 'guarda' &&
        (presidente ? (
          <Folha />
        ) : (
          <Faixa tom="info" titulo="Esta folha é do presidente">
            Ela diz o que a empresa inteira guarda, e quem abre cada coisa. Se alguém perguntar, fale com ele.
          </Faixa>
        ))}
      {parte === 'ajustes' &&
        (presidente ? (
          <AjustesDosDados aoMudarPendentes={setPendentes} />
        ) : (
          <Faixa tom="info" titulo="Estes ajustes são do presidente">
            Você tem o botão &quot;Alguém pediu&quot;, em Pedidos, e as câmeras da sua loja, em Câmeras.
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
