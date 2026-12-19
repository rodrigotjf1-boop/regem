'use client';

import { textoDasNaoGravadas, textoDoBloqueio, type BloqueioDoPonto, type MarcacaoNaoGravada } from '@/lib/ponto-oficial';

// O AVISO DO "MEU PONTO" NAS LOJAS DA SECULLUM (PS-4; protótipo `mockups/regem-ponto-secullum.html`, aba "Terminal do Regem",
// "Meu ponto"): a loja bate o ponto no aparelho ligado à Secullum, e aqui a pessoa só confere — e, se alguma marcação dela
// guardada sem internet não foi gravada, a lista com o que fazer. O terminal tem o aviso dele (`aviso-no-terminal.tsx`).

export function AvisoDoPontoNaLoja({ bloqueio, naoGravadas, hoje }: { bloqueio: BloqueioDoPonto | null; naoGravadas: MarcacaoNaoGravada[]; hoje: string }) {
  const b = bloqueio ? textoDoBloqueio(bloqueio, 'meu_ponto') : null;
  const n = textoDasNaoGravadas(naoGravadas, hoje);
  if (!b && !n) return null;
  return (
    <div className="space-y-2">
      {b && (
        <div role="note" className="space-y-1 rounded-md border border-info/40 bg-info/10 px-3 py-2.5 text-sm">
          <b className="block">{b.titulo}</b>
          {b.linhas.map((l) => (
            <span key={l} className="block">
              {l}
            </span>
          ))}
        </div>
      )}
      {n && (
        <div role="note" className="space-y-1 rounded-md border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm">
          <b className="block">{n.titulo}</b>
          <ul className="list-disc pl-5">
            {n.itens.map((i, k) => (
              <li key={`${i}-${k}`}>{i}</li>
            ))}
          </ul>
          <span className="block">{n.explicacao}</span>
        </div>
      )}
    </div>
  );
}
