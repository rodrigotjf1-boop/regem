'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { texto2 } from '@/components/ui/lista';
import { ApiError, getCategoria, podePerm } from '@/lib/api';
import { apiVagaClt, dataCurta, type TurnoEmAberto, type VagaClt } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { GavetaAbrirVagaClt } from './gaveta-abrir-vaga-clt';
import { deDias, fraseDaPublicada } from './textos-da-vaga';

// A FAIXA DA ESCALA "Turno em aberto há N semanas seguidas" (protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Vaga CLT"; frente 1 da contratação, mig 581). Quando o mesmo turno fica em aberto 4 semanas seguidas, a faixa oferece
// "Abrir vaga CLT"; publicada a vaga, ela diz "Vaga CLT 5x2 publicada" com "Ver a pré-entrevista" (Pessoas › Candidatos).
// Só nuvem, presidente e gerente com Candidatos — o servidor confere tudo de novo; 403/404 = a faixa não aparece.

const VISIVEIS = 3;

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; motivo: string }
  | { tipo: 'pronto'; turnos: TurnoEmAberto[]; publicadas: VagaClt[] }
  | { tipo: 'fora' };

function podeVer(): boolean {
  if (NO_SERVIDOR_DA_LOJA) return false;
  const cat = getCategoria();
  return cat === 'presidente' || (cat === 'gerente' && podePerm('candidatos'));
}

export function FaixaTurnoEmAberto() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [abrindo, setAbrindo] = useState<TurnoEmAberto | null>(null);
  const [todos, setTodos] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    // O perfil se lê depois de montar (o token mora no navegador — V35).
    if (!podeVer()) {
      setEstado({ tipo: 'fora' });
      return;
    }
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    ler(
      () => apiVagaClt.turnosEmAberto(),
      (d) => setEstado({ tipo: 'pronto', turnos: d.turnos ?? [], publicadas: d.publicadas ?? [] }),
      (e) => {
        // Sem acesso ao módulo de vagas ou sem a permissão: a faixa some (não é erro da Escala).
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) setEstado({ tipo: 'fora' });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  if (estado.tipo === 'fora') return null;

  if (estado.tipo === 'carregando') {
    return <div className="h-16 rounded-md bg-muted motion-safe:animate-pulse" role="status" aria-label="Lendo os turnos em aberto" data-faixa-turno-em-aberto />;
  }

  if (estado.tipo === 'erro') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-md border-l-4 border-destructive bg-destructive/10 px-4 py-3" role="alert" data-faixa-turno-em-aberto>
        <p className="min-w-0 flex-1 basis-64 text-sm">Não deu para ler os turnos em aberto agora. Nada se perdeu.</p>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const { turnos, publicadas } = estado;
  const variasLojas = new Set(turnos.map((t) => t.unidadeId)).size > 1;
  const mostrados = todos ? turnos : turnos.slice(0, VISIVEIS);
  const escondidos = turnos.length - mostrados.length;

  return (
    <div className="space-y-2" data-faixa-turno-em-aberto>
      {publicadas.map((v) => (
        <div key={`vaga-${v.id}`} className="flex flex-wrap items-center gap-3 rounded-md border-l-4 border-l-ok bg-ok/10 px-4 py-3" role="status">
          <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
            <p className="font-bold">Vaga CLT {v.escala} publicada</p>
            <p className="break-words">{fraseDaPublicada(v)}</p>
          </div>
          <Link href="/candidatos" className={buttonVariants({ variant: 'outline' })}>
            Ver a pré-entrevista
          </Link>
        </div>
      ))}

      {turnos.length === 0 && publicadas.length === 0 && (
        <div className="rounded-md border border-dashed border-border px-4 py-3 text-sm">
          <p className="font-semibold">Nenhum turno em aberto há 4 semanas seguidas</p>
          <p className={texto2}>Quando um turno fica em aberto semana após semana, esta faixa aparece com o &quot;Abrir vaga CLT&quot;.</p>
        </div>
      )}

      {mostrados.map((t) => (
        <div key={`turno-${t.id}`} className="flex flex-wrap items-center gap-3 rounded-md border-l-4 border-primary bg-primary/10 px-4 py-3">
          <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
            <p className="font-bold">
              Turno em aberto há {t.semanas} semanas seguidas{variasLojas ? ` · ${t.loja}` : ''}
            </p>
            <p className="break-words">
              {t.funcao}, {deDias(t.diasTexto)}, {t.horarioTexto}, em aberto desde {dataCurta(t.abertoDesde)}. Se a loja precisa dele toda
              semana, ele pode virar uma vaga CLT.
            </p>
          </div>
          <Button type="button" onClick={() => setAbrindo(t)}>
            Abrir vaga CLT
          </Button>
        </div>
      ))}

      {turnos.length > VISIVEIS && (
        <Button type="button" variant="ghost" size="sm" aria-expanded={todos} onClick={() => setTodos((x) => !x)}>
          {todos ? 'Mostrar menos' : escondidos === 1 ? 'Ver o outro turno em aberto' : `Ver os outros ${escondidos} turnos em aberto`}
        </Button>
      )}

      {abrindo && (
        <GavetaAbrirVagaClt
          turno={abrindo}
          aoFechar={() => setAbrindo(null)}
          aoPublicada={() => {
            setAbrindo(null);
            carregar();
          }}
        />
      )}
    </div>
  );
}
