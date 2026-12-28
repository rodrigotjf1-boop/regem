'use client';

import { useRef, useState } from 'react';
import { apiDados } from '@/lib/api-dados-da-loja';
import type { ListaDeCasos } from '@/lib/casos-da-loja';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { OCaso } from './o-caso';
import { SemPartir } from './pecas';
import { SumiuOuVazou } from './sumiu-ou-vazou';

// VAZOU (protótipo `mockups/regem-dados-da-loja.html`, "Vazou"): os casos da empresa, ou os da loja de quem está na gerência, um aberto por vez. O botão
// de abrir um caso, em Pedidos, também traz para cá: é aqui que os passos aparecem, na hora.

/** Quantos casos aparecem antes de "Ver todos": o que pede algo vem na frente. */
const PRIMEIROS = 6;

/** `caso`: o que Pedidos ou o aviso do Mister mandou abrir. `novo`: a pessoa já tocou em "Sumiu ou vazou". */
export function Vazou({ caso, novo }: { caso: string | null; novo: boolean }) {
  const [escolhido, setEscolhido] = useState(caso);
  const [abrindo, setAbrindo] = useState(novo);
  const [todos, setTodos] = useState(false);
  const [vez, setVez] = useState(0);
  const leitura = useLeitura<ListaDeCasos>(() => apiDados.casos(), 'casos', true, vez);
  const reler = () => setVez((n) => n + 1);
  // Sem escolha, abre o que mais precisa. Depois de uma ação a ordem da lista muda, e a tela continua no MESMO caso.
  const mostrado = useRef<string | null>(null);
  const casos = leitura.dados?.casos ?? [];
  mostrado.current = escolhido ?? mostrado.current ?? casos[0]?.id ?? null;
  const atual = mostrado.current;
  if (leitura.semAcesso) return <EmptyState icon="🔒" title="Os casos são da loja" description="O suporte da DMS não vê nem mexe." />;

  const lojas = leitura.dados?.lojas ?? [];
  const botao = (
    <Button type="button" variant={atual ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={!lojas.length} onClick={() => setAbrindo(true)}>
      Sumiu ou vazou alguma coisa
    </Button>
  );
  const visiveis = todos ? casos : casos.filter((c, i) => i < PRIMEIROS || c.id === atual);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={`min-w-0 flex-1 basis-72 text-sm ${texto2}`}>
          Celular furtado, WhatsApp clonado, planilha com a pessoa errada. Aqui ficam os passos, e o prazo conta da hora em que a loja soube.
        </p>
        {(casos.length > 0 || !!atual) && botao}
      </div>
      <Parte leitura={leitura} oQue="os casos">
        {(d) =>
          !d.lojas.length ? (
            <Faixa tom="info">Escolha a sua loja no alto da tela para abrir ou ver os casos dela.</Faixa>
          ) : !d.casos.length && !atual ? (
            <EmptyState title="Nenhum caso até agora" description="Se um aparelho sumir, ou um dado for parar com a pessoa errada, abra aqui. Os passos aparecem na hora." action={botao} />
          ) : (
            d.casos.length > 1 && (
              <div role="group" aria-label="Casos" className="flex flex-wrap gap-2">
                {visiveis.map((c) => (
                  <Button
                    key={c.id}
                    type="button"
                    size="sm"
                    variant={c.id === atual ? 'default' : 'outline'}
                    aria-pressed={c.id === atual}
                    className="h-auto min-h-11 max-w-full flex-col items-start gap-0.5 whitespace-normal py-1.5 text-left"
                    onClick={() => setEscolhido(c.id)}
                  >
                    <span className="break-words">{[c.titulo, c.loja].filter(Boolean).join(', ')}</span>
                    <span className="break-words text-xs font-normal">
                      <SemPartir texto={`${c.quando}. ${c.pede}`} />
                    </span>
                  </Button>
                ))}
                {visiveis.length < casos.length && (
                  <Button type="button" size="sm" variant="ghost" className="min-h-11" onClick={() => setTodos(true)}>
                    Ver todos ({casos.length})
                  </Button>
                )}
              </div>
            )
          )
        }
      </Parte>
      {/* A lista que não veio não esconde o caso, e o caso que não veio não esconde a lista. */}
      {atual && (lojas.length > 0 || !leitura.dados) && <OCaso key={atual} id={atual} aoMudar={reler} />}
      {abrindo && lojas.length > 0 && (
        <SumiuOuVazou
          lojas={lojas}
          aoAbrir={(id) => {
            setEscolhido(id);
            setAbrindo(false);
          }}
          aoFechar={() => setAbrindo(false)}
          aoMudar={reler}
        />
      )}
    </div>
  );
}
