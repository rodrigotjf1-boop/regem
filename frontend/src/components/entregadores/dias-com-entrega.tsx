'use client';

import { useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { diasPorExtenso, mesEAno, nomeDoVinculo } from './textos';

// "DIAS COM ENTREGA" DO MÊS (frente 5 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Entregadores"): quantos dias cada entregador entregou neste mês e quais foram. A mesma leitura de Delivery › Relatórios de
// entrega › Por entregador (V74), do dia 1º até o dia da loja que a lista trouxe (V46). Só a contagem, em ordem alfabética: sem
// ranking — a ordem vem do servidor.

type LinhaDoRelatorio = { colaboradorId: string; nome: string | null; vinculo?: string | null; dias: number; datas?: string[] };

export function DiasComEntrega({ hoje }: { hoje: string }) {
  const mes = hoje.slice(0, 7);
  const leitura = useLeitura<{ entregadores?: LinhaDoRelatorio[] }>(() => api.relatorioEntregas(`${mes}-01`, hoje) as Promise<{ entregadores?: LinhaDoRelatorio[] }>, hoje);
  const linhas = leitura.dados?.entregadores ?? [];
  const falha = leitura.erro || leitura.falhaAoAtualizar;

  return (
    <section className="space-y-2" aria-labelledby="dias-com-entrega-t">
      <h3 id="dias-com-entrega-t" className="m-0 font-display text-base font-bold">
        Dias com entrega · {mesEAno(mes)}
      </h3>
      <p className={`m-0 text-sm ${texto2}`}>
        Também em Delivery › Relatórios de entrega › Por entregador. Só a contagem, em ordem alfabética: sem ranking.
      </p>
      {leitura.carregando && !leitura.dados && <SkeletonList rows={2} />}
      {falha && (
        <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-60 break-words">
            Não deu para ler os dias com entrega agora.
            <span className={`block text-xs ${texto2}`}>{falha}</span>
          </span>
          <Button type="button" variant="outline" size="sm" disabled={leitura.carregando} onClick={leitura.recarregar}>
            {leitura.carregando ? 'Lendo…' : 'Tentar de novo'}
          </Button>
        </Card>
      )}
      {leitura.semAcesso && <p className={`m-0 text-sm ${texto2}`}>Seu perfil não tem acesso ao relatório de entregas: ele pede a permissão &quot;Delivery&quot;.</p>}
      {leitura.dados && linhas.length === 0 && <p className={`m-0 text-sm ${texto2}`}>Nenhuma entrega em {mesEAno(mes)} até agora.</p>}
      {linhas.length > 0 && (
        <ListaDados<LinhaDoRelatorio>
          legenda={`Dias com entrega de cada entregador em ${mesEAno(mes)}, em ordem alfabética`}
          linhas={linhas}
          chave={(l) => l.colaboradorId}
          nome={(l) => l.nome ?? ''}
          colunas={[
            { titulo: 'Entregador', celula: (l) => <span className="break-words font-bold">{l.nome ?? '—'}</span> },
            { titulo: 'Vínculo', celula: (l) => nomeDoVinculo(l.vinculo) || '—' },
            { titulo: 'Dias com entrega', classe: 'text-right', celula: (l) => <span className="font-mono">{l.dias}</span> },
            { titulo: 'Quais', celula: (l) => <span className="break-words">{l.datas?.length ? diasPorExtenso(l.datas) : '—'}</span> },
          ]}
        />
      )}
    </section>
  );
}
