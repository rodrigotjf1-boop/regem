'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';

// Peças pequenas das telas do menu Relatórios (mockup `mockups/regem-relatorios.html`).

/** Um indicador: rótulo, número, linha de apoio e, quando há, uma ação (botão) embaixo. */
export interface Indicador {
  rotulo: string;
  valor: React.ReactNode;
  apoio?: string;
  acao?: React.ReactNode;
  /** Ocupa a linha inteira enquanto a grade tem duas colunas (valor longo, com ação). */
  largo?: boolean;
}

/** O texto em volta quebra a linha e não conta na largura que a caixa pede: quem pede largura é só o número. */
const SEM_PEDIR_LARGURA = 'w-0 min-w-full lg:w-auto lg:min-w-0';

/**
 * Indicadores do período: rótulo, número e uma linha de apoio. O número nunca parte no meio (ERR-2065): no estreito são dois por linha, e
 * a caixa cujo número não cabe na metade ocupa a linha inteira; no largo a coluna cabe "R$ 123.456,78" e cresce quando há um maior.
 */
export function Indicadores({ itens }: { itens: (Indicador | null | false | undefined)[] }) {
  const lista = itens.filter((x): x is Indicador => !!x);
  if (!lista.length) return null;
  const comMilhao = lista.some((k) => typeof k.valor === 'string' && k.valor.length > 13);
  return (
    <dl
      data-indicadores
      className={`flex flex-wrap gap-2 lg:grid ${comMilhao ? 'lg:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]' : 'lg:grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))]'}`}
    >
      {lista.map((k) => (
        <div
          key={k.rotulo}
          className={`flex-auto rounded-md border border-border bg-card p-3 lg:min-w-0 ${k.largo ? 'min-w-full' : 'min-w-[calc(50%-0.25rem)]'}`}
        >
          <dt className={`text-xs font-bold ${texto2} ${SEM_PEDIR_LARGURA}`}>{k.rotulo}</dt>
          <dd className="break-words font-mono text-xl font-semibold">{k.valor}</dd>
          {k.apoio && <dd className={`text-xs ${texto2} ${SEM_PEDIR_LARGURA}`}>{k.apoio}</dd>}
          {k.acao && <dd className={`mt-2 ${SEM_PEDIR_LARGURA}`}>{k.acao}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A leitura falhou: diz o que não veio e oferece tentar de novo — falha nunca vira lista vazia. */
export function ErroDeLeitura({ oQue, motivo, aoTentar, ocupado = false }: { oQue: string; motivo: string; aoTentar: () => void; ocupado?: boolean }) {
  return (
    <Card className="space-y-3 border-l-4 border-l-destructive p-5 text-sm">
      <p role="alert">
        <span className="font-bold">Não foi possível carregar {oQue}.</span> {motivo}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={aoTentar} disabled={ocupado}>
        {ocupado ? 'Tentando…' : 'Tentar de novo'}
      </Button>
    </Card>
  );
}

/**
 * A ATUALIZAÇÃO falhou de passagem, mas há uma leitura boa do mesmo recorte (REL-R1-18, V37): os números ficam na tela e
 * esta faixa diz que não são os de agora, com "Tentar de novo".
 */
export function AvisoDeAtualizacao({ oQue, motivo, aoTentar, ocupado = false }: { oQue: string; motivo: string; aoTentar: () => void; ocupado?: boolean }) {
  return (
    <div className="col-span-full flex flex-wrap items-center gap-2 rounded-md border-l-4 border-l-warn bg-warn/10 px-3 py-2 text-sm" role="status" data-aviso-atualizacao>
      <p className="min-w-0 grow basis-64">
        <span className="font-bold">Não foi possível atualizar {oQue}.</span> {motivo} Aparecem os números da última leitura.
      </p>
      <Button type="button" variant="outline" size="sm" onClick={aoTentar} disabled={ocupado}>
        {ocupado ? 'Tentando…' : 'Tentar de novo'}
      </Button>
    </div>
  );
}

/** O servidor devolve no máximo `limite` linhas: quando a lista bate no teto, a tela avisa. */
export function AvisoDeLimite({ linhas, limite, oQue }: { linhas: number; limite: number; oQue: string }) {
  if (linhas < limite) return null;
  return (
    <p className="rounded-md border-l-4 border-l-warn bg-warn/10 px-3 py-2 text-sm" role="status">
      A lista mostra {oQue} mais recentes do período ({limite}). Para ver o que veio antes, escolha um período menor.
    </p>
  );
}
