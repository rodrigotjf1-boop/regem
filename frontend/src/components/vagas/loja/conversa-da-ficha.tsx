'use client';

import { useRef, useState } from 'react';
import { apiCandidatos, type ConversaDaFicha as Conversa } from '@/lib/api-candidatos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { quandoNaFicha } from '@/lib/vagas-ficha';

// "A CONVERSA" DA FICHA (frente 1 da contratação; protótipo, aba "Pré-entrevista"): a conversa inteira do WhatsApp abre aqui,
// na ficha, e fica guardada por 90 dias. Só abre quando a pessoa pede (não lê o WhatsApp a cada ficha aberta). "Não deu para
// ler" é diferente de "sem mensagens" (V37): o servidor diz `lida: false` quando não conseguiu.

type Estado = { tipo: 'fechada' } | { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronta'; conversa: Conversa };

export function ConversaDaFicha({ id, hoje }: { id: string; hoje: string }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'fechada' });
  const ler = useRef(soAMaisNova()).current;

  const abrir = () => {
    setEstado({ tipo: 'lendo' });
    void ler(
      () => apiCandidatos.conversa(id),
      (conversa) => setEstado(conversa.lida ? { tipo: 'pronta', conversa } : { tipo: 'erro', msg: 'Não deu para ler a conversa no WhatsApp agora.' }),
      (e) => setEstado({ tipo: 'erro', msg: e instanceof Error ? e.message : 'Não deu para ler a conversa agora.' }),
    );
  };

  return (
    <div className="space-y-2">
      <p className={`m-0 text-sm ${texto2}`}>A conversa inteira abre aqui, na ficha, e fica guardada por 90 dias.</p>
      {estado.tipo === 'fechada' && (
        <Button type="button" variant="outline" size="sm" onClick={abrir}>
          Abrir a conversa
        </Button>
      )}
      {estado.tipo === 'lendo' && <p className={`m-0 text-sm ${texto2}`}>Lendo a conversa…</p>}
      {estado.tipo === 'erro' && (
        <p role="alert" className="m-0 flex flex-wrap items-center gap-2 text-sm">
          {estado.msg} Nada se perdeu.
          <Button type="button" variant="outline" size="sm" onClick={abrir}>
            Tentar de novo
          </Button>
        </p>
      )}
      {estado.tipo === 'pronta' &&
        (estado.conversa.mensagens.length === 0 ? (
          <p className={`m-0 text-sm ${texto2}`}>Nenhuma mensagem nos últimos {estado.conversa.guardaDias} dias.</p>
        ) : (
          <ol className="m-0 max-h-96 list-none space-y-2 overflow-y-auto rounded-lg bg-secondary p-3" aria-label="Mensagens da conversa">
            {estado.conversa.mensagens.map((m, i) => (
              <li key={`${m.id}-${i}`} className={`flex ${m.deLoja ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] min-w-0 rounded-lg px-3 py-2 text-sm ${m.deLoja ? 'bg-card' : 'border border-border bg-background'}`}>
                  <span className="sr-only">{m.deLoja ? 'A loja: ' : 'A pessoa: '}</span>
                  <span className="block whitespace-pre-wrap break-words">{m.texto || (m.midia ? '📎 Mídia (foto, áudio ou documento)' : '—')}</span>
                  <time className={`block text-right font-mono text-xs ${texto2}`}>{Number.isFinite(m.em) && m.em > 0 ? quandoNaFicha(new Date(m.em * 1000).toISOString(), hoje) : '—'}</time>
                </div>
              </li>
            ))}
          </ol>
        ))}
    </div>
  );
}
