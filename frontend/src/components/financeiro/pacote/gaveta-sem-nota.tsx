'use client';

import { useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { emReais } from '@/lib/contas-a-pagar';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { quandoFoi, TOM_DA_FAIXA, type SemNotaNaTela } from '@/lib/pacote-contador';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '../contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '../contas/pecas';
import { Caminho, VOLTAR_AS_PARTES } from './gaveta-da-parte';

// AS VENDAS SEM NOTA (PC-7), só do presidente: por que cada uma ficou sem, em qual loja, quanto soma e o que fazer; e uma a uma, enquanto o pacote não foi.

type Venda = NonNullable<SemNotaNaTela['vendas']>[number];
const aNota = ({ nota }: Venda): string => (nota ? `, nota ${nota.numero} da série ${nota.serie}${nota.codigo ? `, resposta ${nota.codigo} da SEFAZ` : ''}` : '');

export function GavetaSemNota({ mes, vez, aoFechar }: { mes: string; vez: number; aoFechar: () => void }) {
  const [pagina, setPagina] = useState(1);
  // A página entra na vez da leitura: trocar de página lê de novo, e só a resposta da última vale.
  const { l, carregar } = useLeitura(() => apiPacote.semNota(mes, pagina), vez * 10_000 + pagina, 'Não consegui abrir as vendas sem nota agora.');
  const v = l.tipo === 'ok' ? l.v : null;
  const hoje = hojeNaLoja();
  return (
    <Gaveta
      titulo={v?.titulo ?? 'Vendas sem nota'}
      aoFechar={aoFechar}
      voltarPara={VOLTAR_AS_PARTES}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {v && (
            <Caminho onde={v.onde} className={cn(buttonVariants(), BOTAO_DO_PE)}>
              Abrir em Notas fiscais
            </Caminho>
          )}
        </>
      }
    >
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Abrindo as vendas sem nota…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {v && (
        <div className="space-y-4 text-sm">
          {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />}
          <Faixa tom={TOM_DA_FAIXA[v.topo.tom]} titulo={v.topo.titulo}>
            {v.topo.texto}
          </Faixa>
          {v.grupos.map((g) => (
            <Secao key={g.chave} titulo={g.motivo}>
              <Pares>
                <Par rotulo="Loja">{g.loja}</Par>
                <Par rotulo="Vendas">{g.vendas.toLocaleString('pt-BR')}</Par>
                <Par rotulo="Valor">
                  <span className="whitespace-nowrap font-mono">{emReais(g.centavos)}</span>
                </Par>
              </Pares>
              <p className="break-words">{g.fazer}</p>
            </Secao>
          ))}
          {!!v.vendas?.length && (
            <Secao titulo="Uma a uma">
              <ul className="space-y-2">
                {v.vendas.map((x, i) => (
                  <li key={i} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 border-b border-border pb-2 last:border-b-0 last:pb-0">
                    <span className="min-w-0 break-words">
                      {quandoFoi(x.em, hoje)}
                      <span className={`block text-xs ${texto2}`}>
                        {x.loja}, {x.canal}
                      </span>
                      <span className={`block text-xs ${texto2}`}>
                        {x.motivo}
                        {aNota(x)}
                      </span>
                    </span>
                    <span className="ml-auto whitespace-nowrap font-mono font-semibold">{emReais(x.centavos)}</span>
                  </li>
                ))}
              </ul>
              {v.paginas > 1 && (
                <nav className="flex flex-wrap items-center justify-between gap-2" aria-label="Páginas das vendas sem nota">
                  <span className={texto2}>
                    Página {v.pagina} de {v.paginas}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={v.pagina <= 1} onClick={() => setPagina(v.pagina - 1)}>
                      Anterior
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={v.pagina >= v.paginas} onClick={() => setPagina(v.pagina + 1)}>
                      Próxima
                    </Button>
                  </span>
                </nav>
              )}
            </Secao>
          )}
        </div>
      )}
    </Gaveta>
  );
}
