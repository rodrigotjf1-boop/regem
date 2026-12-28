'use client';

import { useEffect, useState } from 'react';
import { idDoEndereco } from '@/lib/dados-da-loja';
import { Button } from '@/components/ui/button';
import { Partes } from '@/components/ui/partes';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { AjustesDosDados } from './ajustes-dos-dados';
import { Cameras } from './cameras';
import { Folha } from './folha';
import { Pedidos } from './pedidos';
import { Vazou } from './vazou';

// CONFIGURAÇÕES › DADOS E CÂMERAS (protótipo `mockups/regem-dados-da-loja.html`): os pedidos das pessoas, as câmeras, o caso de quando some ou vaza, a
// folha do que a loja guarda e os ajustes. A gerência vê os pedidos, as câmeras e os casos da loja dela.

const PARTES = [
  { key: 'pedidos', label: 'Pedidos' },
  { key: 'cameras', label: 'Câmeras' },
  { key: 'vazou', label: 'Vazou' },
  { key: 'guarda', label: 'O que a loja guarda' },
  { key: 'ajustes', label: 'Ajustes' },
] as const;
type Qual = (typeof PARTES)[number]['key'];
const ehParte = (v: string | null): v is Qual => PARTES.some((p) => p.key === v);
/** Com que caso a parte "Vazou" abre, e se já é para contar um novo. */
interface DoVazou { caso: string | null; novo: boolean }
const VAZOU: DoVazou = { caso: null, novo: false };

export function DadosDaLoja({ presidente }: { presidente: boolean }) {
  const [parte, setParte] = useState<Qual>('pedidos');
  const [pendentes, setPendentes] = useState(0);
  const [indo, setIndo] = useState<Qual | null>(null);
  const [doVazou, setDoVazou] = useState(VAZOU);
  // O endereço abre a parte (`/dados-da-loja?parte=cameras`), ou um caso direto (`?caso=<id>`).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const [caso, pedida] = [idDoEndereco(q, 'caso'), q.get('parte')];
    if (caso) {
      setDoVazou({ caso, novo: false });
      setParte('vazou');
    } else if (ehParte(pedida)) setParte(pedida);
  }, []);
  const irPara = (p: Qual, vazou = VAZOU) => {
    setIndo(null);
    setPendentes(0);
    setDoVazou(vazou);
    setParte(p);
    const q = new URLSearchParams(window.location.search);
    if (q.has('parte') || q.has('caso')) window.history.replaceState(null, '', window.location.pathname);
  };

  return (
    <div className="space-y-5">
      <Partes partes={[...PARTES]} ativa={parte} aoEscolher={(p) => (p === parte ? undefined : pendentes ? setIndo(p) : irPara(p))} rotulo="Partes de Dados e câmeras" />
      {parte === 'pedidos' && <Pedidos aoIrParaCameras={() => irPara('cameras')} aoIrParaVazou={(caso) => irPara('vazou', { caso, novo: !caso })} />}
      {parte === 'cameras' && <Cameras />}
      {parte === 'vazou' && <Vazou caso={doVazou.caso} novo={doVazou.novo} />}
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
            Você tem os botões &quot;Alguém pediu&quot; e &quot;Sumiu ou vazou alguma coisa&quot;, em Pedidos, e as câmeras da sua loja, em Câmeras.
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
