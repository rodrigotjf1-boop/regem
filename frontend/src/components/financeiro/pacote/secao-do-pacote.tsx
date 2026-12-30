'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Falhou } from '../contas/leitura';
import { AjustesDoPacote } from './ajustes-do-pacote';
import { OMes } from './o-mes';
import { OsMeses } from './os-meses';
import type { PortaDoPacote } from './porta';

// FINANCEIRO › PACOTE DO CONTADOR (protótipo `mockups/regem-pacote-do-contador.html`, PC-1): o pacote do mês, os meses mandados e os ajustes. As três partes são do
// presidente; o gerente vê só o mês, com o que falta da loja dele. `/financeiro?pacote=mes`, `meses` ou `ajustes` abre direto na parte.

type Parte = 'mes' | 'meses' | 'ajustes';
const semEfeito = () => {};

/** A aba, com a porta: enquanto ela não respondeu ou não abriu, a página não espera por ela. */
export function AbaDoPacote({ porta, tentar, presidente, aoConferir }: {
  porta: PortaDoPacote;
  tentar: () => void;
  presidente: boolean;
  /** A guia que o escritório mandou se confere em Impostos e obrigações. */
  aoConferir: (id: string) => void;
}) {
  if (porta.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={porta.msg} tentar={tentar} />
      </Card>
    );
  if (porta.tipo !== 'ligada')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Abrindo o pacote do contador…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  return presidente ? <DoPresidente aoConferir={aoConferir} /> : <OMes mes={null} aoSaber={semEfeito} aoAjustes={semEfeito} aoConferir={semEfeito} />;
}

function DoPresidente({ aoConferir }: { aoConferir: (id: string) => void }) {
  const [parte, setParte] = useState<Parte>('mes');
  /** O mês aberto na primeira parte. Nulo: o último que fechou. */
  const [mes, setMes] = useState<string | null>(null);
  const [nome, setNome] = useState('O pacote do mês');
  const [pendentes, setPendentes] = useState(0);
  /** Para onde a pessoa ia, com ajustes por salvar. */
  const [indo, setIndo] = useState<Parte | null>(null);
  const abriu = useRef(false);

  useEffect(() => {
    if (abriu.current) return;
    abriu.current = true;
    const pedida = new URLSearchParams(window.location.search).get('pacote');
    if (pedida === 'meses' || pedida === 'ajustes') setParte(pedida);
  }, []);
  const abrir = useCallback((p: Parte) => {
    setIndo(null);
    setParte(p);
    // O link que trouxe a pessoa já cumpriu o papel: recarregar não a leva de volta para lá.
    if (new URLSearchParams(window.location.search).has('pacote')) window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const ir = (p: Parte) => (pendentes > 0 && p !== parte ? setIndo(p) : abrir(p));

  return (
    <div className="space-y-4">
      <Partes
        rotulo="Partes do pacote do contador"
        partes={[
          { key: 'mes', label: nome },
          { key: 'meses', label: 'Meses mandados' },
          { key: 'ajustes', label: 'Ajustes' },
        ]}
        ativa={parte}
        aoEscolher={ir}
      />
      {parte === 'mes' && <OMes key={mes ?? 'ultimo'} mes={mes} aoSaber={setNome} aoAjustes={() => abrir('ajustes')} aoConferir={aoConferir} />}
      {parte === 'meses' && (
        <OsMeses
          aoVer={(m) => {
            setMes(m);
            abrir('mes');
          }}
        />
      )}
      {parte === 'ajustes' && <AjustesDoPacote aoPendentes={setPendentes} />}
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
              <Button type="button" variant="destructive" onClick={() => abrir(indo)}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">{pendentes === 1 ? 'Uma alteração ainda não foi salva. Se sair agora, ela se perde.' : `${pendentes} alterações ainda não foram salvas. Se sair agora, elas se perdem.`}</p>
        </Dialogo>
      )}
    </div>
  );
}
