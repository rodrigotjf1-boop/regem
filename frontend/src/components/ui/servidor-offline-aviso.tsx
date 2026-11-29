'use client';

import { useState } from 'react';
import { useConexaoServidor } from '@/lib/conexao-servidor';
import { avisoDeQuedaVisivel } from '@/lib/conexao-servidor-regras';

// Verificador do servidor local (só no app do EDGE). Se o servidor local cair
// COM o app aberto (queda do edge / problema no PC), avisa e oferece abrir o
// MODO NUVEM (espelho online). É o "escape hatch" da operação híbrida.
//   - Só age quando NEXT_PUBLIC_EDGE=1 (na nuvem não faz sentido — e nem mede).
//   - Exige 2 falhas seguidas para não reagir a um piscar de rede.
//   - "Abrir modo nuvem" = navegar para o app da nuvem (login acontece lá).
// A medição é a mesma do indicador "Servidor da loja" (`lib/conexao-servidor`): uma só por tela.
const EDGE = process.env.NEXT_PUBLIC_EDGE === '1';
const CLOUD = process.env.NEXT_PUBLIC_CLOUD_APP_URL || 'https://app.dmsregem.com';

export function ServidorOfflineAviso() {
  // EDGE é fixado na compilação: a escolha não muda entre renderizações (os ganchos ficam estáveis).
  return EDGE ? <AvisoNoModoLocal /> : null;
}

function AvisoNoModoLocal() {
  const conexao = useConexaoServidor();
  // A queda dispensada (pelo instante em que ela começou): "Continuar tentando o local" vale SÓ para ela — voltou e caiu
  // de novo, avisa de novo (antes a dispensa valia até sair da tela — EDGE-R2-17).
  const [dispensadaDe, setDispensadaDe] = useState<number | null>(null);

  // 2 falhas seguidas (~10 s) = offline de verdade
  if (!avisoDeQuedaVisivel(conexao, dispensadaDe)) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-amber-500/40 bg-amber-500/10 px-5 py-3">
      <span className="flex-1 text-sm font-medium text-amber-800 dark:text-amber-300">
        ⚠️ Servidor local indisponível. Você pode continuar operando na nuvem enquanto ele volta.
      </span>
      <a
        href={CLOUD}
        className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
      >
        ☁️ Abrir modo nuvem
      </a>
      <button
        type="button"
        onClick={() => setDispensadaDe(conexao.semRespostaDesde)}
        className="text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        Continuar tentando o local
      </button>
    </div>
  );
}
