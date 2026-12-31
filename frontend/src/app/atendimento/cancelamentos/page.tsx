'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { handleApiError } from '@/lib/api';
import { lerCancelamentosDisponivel } from '@/lib/api-cancelamentos';
import { CancelamentosParaContestar } from '@/components/atendimento/cancelamentos/cancelamentos-para-contestar';
import { Shell } from '@/components/app-shell/shell';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

type Porta = { tipo: 'lendo' } | { tipo: 'nao' } | { tipo: 'erro'; msg: string } | { tipo: 'sim' };

export default function CancelamentosPage() {
  // A mesma página no primeiro desenho, na nuvem e no servidor da loja: quem decide é a leitura, depois dela.
  const [porta, setPorta] = useState<Porta>({ tipo: 'lendo' });
  const ler = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return setPorta({ tipo: 'nao' });
    setPorta({ tipo: 'lendo' });
    void lerCancelamentosDisponivel().then(
      (d) => setPorta({ tipo: d.ligado ? 'sim' : 'nao' }),
      (e) => setPorta({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir os cancelamentos agora. Nada mudou.') }),
    );
  }, []);
  useEffect(ler, [ler]);

  return (
    <Shell
      eyebrow="Atendimento"
      title="Cancelamentos para contestar"
      actions={
        <Link href="/atendimento" className={LINK_DE_BOTAO}>
          Voltar ao Atendimento
        </Link>
      }
    >
      {porta.tipo === 'lendo' && <SkeletonList rows={4} />}
      {porta.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={porta.msg} tentar={ler} />
        </Card>
      )}
      {porta.tipo === 'nao' && (
        <Card className="space-y-1 p-4 text-sm">
          <h2 className="font-display text-base font-bold">Esta parte não está aberta aqui</h2>
          <p className="break-words">{NO_SERVIDOR_DA_LOJA ? 'Os cancelamentos para contestar ficam no Regem pela internet.' : 'Ela é do presidente e do gerente, e ainda pode não estar ligada nesta empresa.'}</p>
        </Card>
      )}
      {porta.tipo === 'sim' && <CancelamentosParaContestar />}
    </Shell>
  );
}
