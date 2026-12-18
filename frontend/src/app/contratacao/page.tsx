'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Shell } from '@/components/app-shell/shell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { texto2 } from '@/components/ui/lista';
import { AjustesDaContratacaoTela } from '@/components/contratacao/ajustes-da-contratacao';
import { ApiError } from '@/lib/api';
import { apiContratacao, type AjustesDaContratacao } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// Pessoas › Contratação (frente 1 da contratação, migs 580 e 581; protótipo `mockups/regem-contratacao-intermitente.html`).
// Por enquanto só os Ajustes: a pré-entrevista no WhatsApp, o piso da função e a convenção ou o acordo coletivo. As outras
// partes do protótipo (Admissões, Convocações, Contas do dia, Pagamentos, Fechamento do mês) chegam nas frentes seguintes.
// Só nuvem; presidente e gerente com "Candidatos" — o servidor confere tudo de novo, a tela só esconde.

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'pronto'; dados: AjustesDaContratacao }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'erro'; motivo: string };

export default function ContratacaoPage() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) {
      setEstado({ tipo: 'aviso', texto: 'A contratação fica no Regem na nuvem. Abra esta mesma tela por lá.' });
      return;
    }
    setEstado({ tipo: 'carregando' });
    ler(
      () => apiContratacao.ajustes(),
      (dados) => setEstado({ tipo: 'pronto', dados }),
      (e) => {
        // A loja a escolher (presidente em "Todas as lojas") e a falta de acesso não são falha de leitura: a tela diz o porquê.
        if (e instanceof ApiError && (e.status === 400 || e.status === 403 || e.status === 404)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  return (
    <Shell eyebrow="Pessoas" title="Contratação">
      <div className="mx-auto w-full max-w-5xl space-y-4">
        {estado.tipo === 'carregando' && <SkeletonList rows={4} />}
        {estado.tipo === 'aviso' && (
          <Card className="p-6 text-sm">
            <p>{estado.texto}</p>
          </Card>
        )}
        {estado.tipo === 'erro' && (
          <Card className="space-y-3 border-l-4 border-l-destructive p-5 text-sm">
            <p role="alert">
              Não deu para ler os ajustes da contratação agora. Nada se perdeu.
              {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {estado.tipo === 'pronto' && <AjustesDaContratacaoTela dados={estado.dados} aoSalvo={(dados) => setEstado({ tipo: 'pronto', dados })} />}
      </div>
    </Shell>
  );
}
