'use client';

import { useEffect, useRef, useState } from 'react';
import { diaBr } from '@/lib/conciliacao';
import { apiLucro } from '@/lib/api-lucro';
import { deParaPorLugar, noRegem, nosAplicativos, porPrato, quando, temIndo, type LinhaDoAplicativo, type MudancaVista, type Textos } from '@/lib/lucro-do-prato';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { texto2 } from '@/components/ui/lista';

// COMO FOI: o que já vale no Regem e o que cada aplicativo fez com o preço. O envio sai logo depois de gravar e leva alguns segundos: enquanto
// há preço a caminho, a tela relê, por até um minuto. "Foi" só com o aplicativo confirmando.

const ACOMPANHAR_MS = 5_000;
const ACOMPANHAR_VEZES = 12;
const ID = 'lucro-como-foi';

const COR: Record<LinhaDoAplicativo['tom'], string> = { ok: 'bg-ok', info: 'bg-info', aviso: 'bg-warn', critico: 'bg-destructive' };

/** Relê a mudança enquanto algum preço está a caminho. */
function useAcompanhar(inicial: MudancaVista): { m: MudancaVista; parou: boolean } {
  const [m, setM] = useState(inicial);
  const [voltas, setVoltas] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  const falta = temIndo(m);
  useEffect(() => {
    if (!falta || voltas >= ACOMPANHAR_VEZES) return;
    // Uma leitura que falha não diz nada de novo: a próxima volta tenta outra vez.
    const t = setTimeout(() => void ler(() => apiLucro.mudanca(inicial.id), setM, undefined, () => setVoltas((n) => n + 1)), ACOMPANHAR_MS);
    return () => clearTimeout(t);
  }, [falta, voltas, ler, inicial.id]);
  useEffect(() => () => ler.invalidar(), [ler]);
  return { m, parou: falta && voltas >= ACOMPANHAR_VEZES };
}

export function ComoFoi({ mudanca, textos, hoje, deAntes = false }: { mudanca: MudancaVista; textos: Textos; hoje: string; /** Uma mudança de outro dia: o preço pode já ser outro. */ deAntes?: boolean }) {
  const { m, parou } = useAcompanhar(mudanca);
  // Os botões que a pessoa usou saíram da tela: o cursor vai para o resultado, e o leitor de tela o lê.
  useEffect(() => {
    if (!deAntes) document.getElementById(ID)?.focus();
  }, [deAntes]);
  const apps = nosAplicativos(m.precos, textos);
  const pratos = porPrato(m.precos);
  return (
    <div className="space-y-4 text-sm">
      {deAntes ? (
        <p className="break-words">
          {m.voltaDe ? 'Voltou ao preço de antes' : 'O preço mudou'} em {quando(m.em)}
          {m.quem && `, por ${m.quem}`}.
        </p>
      ) : (
        <div id={ID} tabIndex={-1} className="space-y-1 rounded-md border-l-4 border-ok bg-ok/10 p-3 outline-none">
          <b className="block">{m.voltaDe ? 'Voltou ao preço de antes.' : 'Mudado.'}</b>
          <span className="block break-words">{noRegem(m.precos, textos)}</span>
        </div>
      )}
      <ul className="space-y-2">
        {pratos.map((x) => (
          <li key={x.prato} className="min-w-0 break-words">
            <b className="block">{x.nome}</b>
            {deParaPorLugar(x.precos, textos).map((linha) => (
              <span key={linha} className="block break-words">
                {linha}
              </span>
            ))}
          </li>
        ))}
      </ul>
      {apps.length > 0 && (
        <div role="status" className="space-y-3">
          {apps.map((a) => (
            <section key={a.app} aria-label={a.nome} className="rounded-lg border border-border p-3">
              <h3 className="font-display font-bold">{a.nome}</h3>
              <ul className="mt-1 space-y-1">
                {a.linhas.map((l, i) => (
                  <li key={i} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
                    <span className={cn('mt-1.5 h-2 w-2 flex-none rounded-full', COR[l.tom])} aria-hidden="true" />
                    <span className="min-w-0 break-words">{l.texto}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {parou && <p className="break-words">Está demorando mais que o normal. {deAntes ? 'Abra de novo daqui a pouco.' : 'Veja depois em "Preços mudados por aqui".'}</p>}
        </div>
      )}
      {m.podemVoltar > 0 && <p className={`break-words ${texto2}`}>Dá para voltar ao preço de antes até {diaBr(m.voltaAte, hoje)}.</p>}
    </div>
  );
}
