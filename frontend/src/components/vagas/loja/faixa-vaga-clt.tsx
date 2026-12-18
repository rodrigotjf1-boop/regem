'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError, getCategoria, podePerm } from '@/lib/api';
import { apiVagaClt, type VagaClt } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { linhaDaVagaAberta } from '@/components/vaga-clt/textos-da-vaga';
import { GavetaAvisarBanco } from './gaveta-avisar-banco';

// A VAGA CLT NA FAIXA "Vaga aberta" DE CANDIDATOS (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Vaga CLT",
// "A vaga publicada em Pessoas › Candidatos"; frente 1 da contratação, mig 581). A vaga que nasceu da Escala aparece como
// as outras, com "Avisar o banco de talentos" — que só existe quando a função está na Página de vagas da loja (é por ela
// que o banco de talentos sabe o que cada pessoa quer). Só nuvem; 403/404 = a faixa não aparece.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' } | { tipo: 'pronto'; vagas: VagaClt[] } | { tipo: 'fora' };

function podeVer(): boolean {
  if (NO_SERVIDOR_DA_LOJA) return false;
  const cat = getCategoria();
  return cat === 'presidente' || (cat === 'gerente' && podePerm('candidatos'));
}

/**
 * `aoAvisar`: a página de Candidatos passa o mesmo "avisar" da faixa da Página de vagas (uma gaveta só na tela); sem ele,
 * a faixa abre a própria gaveta. `versao`: muda quando a página quer reler (depois de avisar o banco, por exemplo).
 */
export function FaixaVagaClt({ versao = 0, aoAvisar }: { versao?: number; aoAvisar?: (funcao: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [avisando, setAvisando] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    if (!podeVer()) {
      setEstado({ tipo: 'fora' });
      return;
    }
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    ler(
      () => apiVagaClt.abertas(),
      (d) => setEstado({ tipo: 'pronto', vagas: d.vagas ?? [] }),
      (e) => setEstado(e instanceof ApiError && (e.status === 403 || e.status === 404) ? { tipo: 'fora' } : { tipo: 'erro' }),
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  if (estado.tipo === 'fora') return null;

  if (estado.tipo === 'carregando') {
    return <div className="h-14 rounded-md bg-muted motion-safe:animate-pulse" role="status" aria-label="Lendo as vagas CLT" data-faixa-vaga-clt />;
  }

  if (estado.tipo === 'erro') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-md border-l-4 border-l-destructive bg-destructive/10 px-4 py-3" role="alert" data-faixa-vaga-clt>
        <p className="min-w-0 flex-1 basis-64 text-sm">Não deu para ler as vagas agora. Nada se perdeu.</p>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const avisar = (funcao: string) => (aoAvisar ? aoAvisar(funcao) : setAvisando(funcao));
  // Com vagas de mais de uma loja na tela (o presidente em "Todas as lojas"), cada uma diz de qual loja é.
  const variasLojas = new Set(estado.vagas.map((v) => v.unidadeId)).size > 1;

  return (
    <div className="space-y-2" data-faixa-vaga-clt>
      {estado.vagas.length === 0 ? (
        <div className="rounded-md border border-dashed border-border px-4 py-3 text-sm">
          <p className="font-semibold">Nenhuma vaga aberta</p>
          <p className={texto2}>A vaga CLT que nasce da Escala aparece aqui, e a pré-entrevista começa no WhatsApp.</p>
        </div>
      ) : (
        estado.vagas.map((v) => (
          <div key={`vaga-clt-${v.id}`} className="flex flex-wrap items-center gap-3 rounded-md border-l-4 border-l-primary bg-primary/10 px-4 py-3">
            <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
              <p className="break-words font-bold">
                📣 Vaga aberta: {v.funcaoNome} · CLT {v.escala}
                {variasLojas && v.loja ? <span className={`font-normal ${texto2}`}> · {v.loja}</span> : null}
              </p>
              <p className="break-words">{linhaDaVagaAberta(v)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {v.publicadaHoje && <Selo tom="info">Nova</Selo>}
              {v.funcaoDaPagina && (
                <Button type="button" onClick={() => avisar(v.funcaoDaPagina as string)}>
                  Avisar o banco de talentos
                </Button>
              )}
            </div>
          </div>
        ))
      )}

      {avisando !== null && (
        <GavetaAvisarBanco funcaoInicial={avisando} aoFechar={() => setAvisando(null)} aoMudar={() => carregar()} />
      )}
    </div>
  );
}
