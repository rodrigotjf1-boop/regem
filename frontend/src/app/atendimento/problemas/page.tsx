'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/app-shell/shell';
import { QuemTeveProblema } from '@/components/atendimento/problemas/quem-teve-problema';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { LINK_DE_BOTAO } from '@/components/lucro/pecas';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { api, handleApiError } from '@/lib/api';

type Porta = { tipo: 'lendo' } | { tipo: 'nao' } | { tipo: 'erro'; msg: string } | { tipo: 'sim' };

export default function QuemTeveProblemaPage() {
  // A mesma página no primeiro desenho, na nuvem e no servidor da loja: quem decide é a leitura, depois dela.
  const [porta, setPorta] = useState<Porta>({ tipo: 'lendo' });
  const ler = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return setPorta({ tipo: 'nao' });
    setPorta({ tipo: 'lendo' });
    void api.modulosMeus().then(
      (m: { avaliacoes_com_resposta?: boolean } | null) => setPorta({ tipo: m?.avaliacoes_com_resposta === true ? 'sim' : 'nao' }),
      (e: unknown) => setPorta({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir esta parte agora. Nada mudou.') }),
    );
  }, []);
  useEffect(ler, [ler]);

  return (
    <Shell
      eyebrow="Atendimento"
      title="Quem teve problema"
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
          <p className="break-words">{NO_SERVIDOR_DA_LOJA ? 'Quem teve problema fica no Regem pela internet.' : 'Ela é do presidente e do gerente, e ainda pode não estar ligada nesta empresa.'}</p>
        </Card>
      )}
      {porta.tipo === 'sim' && <QuemTeveProblema />}
    </Shell>
  );
}
