'use client';

import { textoDasNaoGravadas, textoDoBloqueio, type BloqueioDoPonto, type MarcacaoNaoGravada } from '@/lib/ponto-oficial';

// O AVISO DO TERMINAL DE PONTO NAS LOJAS DA SECULLUM (PS-4; protótipo `mockups/regem-ponto-secullum.html`, aba "Terminal do
// Regem"): no lugar dos botões de marcar, "o ponto desta loja é marcado no aparelho de ponto" e desde quando; e as marcações
// da pessoa guardadas sem internet que não foram gravadas. O tema escuro do terminal (as cores dele, as mesmas da página).

export function AvisoNoTerminal({ bloqueio, compacto = false }: { bloqueio: BloqueioDoPonto; compacto?: boolean }) {
  const t = textoDoBloqueio(bloqueio, 'terminal');
  const linhas = compacto ? t.linhas.slice(0, 1) : t.linhas;
  return (
    <div role="note" className="w-full max-w-md space-y-1.5 rounded-2xl border border-[#2A495C] bg-[#16303F] px-5 py-4 text-left">
      <b className="block font-display text-lg leading-snug text-[#EAF2F7]">{t.titulo}</b>
      {linhas.map((l) => (
        <p key={l} className="text-sm text-[#B9CBD7]">
          {l}
        </p>
      ))}
    </div>
  );
}

export function NaoGravadasNoTerminal({ lista, nome, hoje }: { lista: MarcacaoNaoGravada[]; nome: string | null; hoje: string }) {
  const t = textoDasNaoGravadas(lista, hoje);
  if (!t) return null;
  return (
    <div role="note" className="w-full max-w-md space-y-1.5 rounded-2xl border border-[#FFB13D]/50 bg-[#FFB13D]/10 px-5 py-4 text-left">
      <b className="block text-base leading-snug text-[#FFD08A]">{t.titulo}</b>
      <ul className="space-y-0.5 text-sm text-[#EAF2F7]">
        {t.itens.map((i, k) => (
          <li key={`${i}-${k}`} className="font-mono">
            {nome ? `${nome} · ` : ''}
            {i}
          </li>
        ))}
      </ul>
      <p className="text-sm text-[#B9CBD7]">{t.explicacao}</p>
    </div>
  );
}
