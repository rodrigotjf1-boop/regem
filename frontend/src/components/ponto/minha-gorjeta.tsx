'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Faixa, ListaDePares } from '@/components/prazos-pessoas/pecas';
import { apiGorjeta } from '@/lib/api-gorjeta';
import type { MinhaGorjeta as OQueVeio, MinhaParte } from '@/lib/gorjeta';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { reais } from '@/lib/prazos-pessoas';

// MINHA GORJETA, EM MEU PONTO (protótipo, aba "Gorjeta", vista da pessoa; DP-14): a parte de quem entrou, e só depois de a loja fechar o mês.
// Nunca há nada de outra pessoa aqui: o servidor só manda a de quem está com a sessão aberta. Onde a loja não divide a gorjeta pelo Regem, no
// servidor da loja ou se a leitura falhar, nada aparece: o bloco se acrescenta a uma tela de todos e nunca a derruba.

/** A parte muda uma vez por mês, quando a loja fecha. Voltar à aba também relê. */
const DE_NOVO_MS = 10 * 60_000;
const chaveDe = (m: MinhaParte): string => `${m.mes}|${m.loja}`;

export function MinhaGorjeta() {
  return NO_SERVIDOR_DA_LOJA ? null : <DaPessoa />;
}

function DaPessoa() {
  const [g, setG] = useState<OQueVeio | null>(null);
  const [escolhido, setEscolhido] = useState('');
  const ler = useRef(soAMaisNova()).current;
  // Resposta que não é a da gorjeta (um servidor de antes desta frente): nada a mostrar, em vez de um erro no meio do ponto.
  const carregar = useCallback(() => void ler(apiGorjeta.minha, (r) => setG(Array.isArray(r?.meses) ? r : null), () => undefined), [ler]);
  useEffect(() => {
    carregar();
    const parar = lerComAbaVisivel(carregar, DE_NOVO_MS);
    return () => {
      parar();
      ler.invalidar();
    };
  }, [carregar, ler]);

  if (!g || (!g.aberto && !g.meses.length)) return null;
  const m = g.meses.find((x) => chaveDe(x) === escolhido) ?? g.meses[0];
  const comLoja = new Set(g.meses.map((x) => x.loja)).size > 1;
  return (
    <Card className="space-y-3 p-4" data-minha-gorjeta>
      <h2 className="font-display text-base font-bold">Minha gorjeta</h2>
      {g.aberto && (
        <Faixa tom="info" titulo={g.aberto.nome}>
          {g.aberto.texto}
        </Faixa>
      )}
      {g.meses.length > 1 && (
        <FiltroSelect
          id="minha-gorjeta-mes"
          rotulo="Mês"
          opcoes={g.meses.map((x) => ({ v: chaveDe(x), rotulo: comLoja ? `${x.nome}, ${x.loja}` : x.nome }))}
          valor={chaveDe(m)}
          aoMudar={setEscolhido}
        />
      )}
      {m && (
        <>
          <Faixa tom="ok">
            <b className="block text-base">
              {m.nome}: <span className="whitespace-nowrap font-mono">{reais(m.centavos)}</span>
            </b>
            Entra no seu contracheque.
          </Faixa>
          <ListaDePares
            pares={[
              ...(m.total === null ? [] : [{ nome: 'Total da loja no mês', valor: reais(m.total), nota: null }]),
              ...(m.equipe === null ? [] : [{ nome: 'Para a equipe', valor: reais(m.equipe), nota: null }]),
              ...(m.horas === null ? [] : [{ nome: 'As suas horas', valor: m.horas, nota: null }]),
              { nome: 'Os seus pontos', valor: m.pontos, nota: null },
            ]}
          />
        </>
      )}
      <p className={`break-words text-sm ${texto2}`}>Você vê só a sua parte. Algo errado nas horas? Fale com a gerência.</p>
    </Card>
  );
}
