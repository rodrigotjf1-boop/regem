'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { AjustesDasCompras } from '@/components/compras/ajustes-das-compras';

/** Configurações › Compras: o que a conta do pedido pronto olha, e quando os preços pedem atenção. */
export default function ComprasConfigPage() {
  const router = useRouter();
  useEffect(() => {
    if (!getToken()) router.replace('/entrar');
  }, [router]);
  return (
    <Shell eyebrow="Configurações" title="Compras">
      <AjustesDasCompras />
    </Shell>
  );
}
