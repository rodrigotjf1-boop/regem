'use client';

import { useRef, useState } from 'react';
import { ORGAOS, type Orgao, type VisitaNoAlto } from '@/lib/fiscalizacao';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { RecadoDoErro } from '../governo/pecas';
import { AbertasNoAlto } from './abertas';

// "QUEM VEIO?" (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"): com o fiscal ao lado, um toque no órgão abre a visita. Quem tem mais de uma loja
// à vista diz antes em qual ele está. A mesma gaveta corrige o toque errado.

export function QuemVeio({ titulo, aviso, lojas, abertas = [], agora, enviando = false, erro = '', voltarPara, aoEscolher, aoVerAVisita, aoFechar }: {
  titulo: string;
  aviso: string;
  /** Vazia: a tela não sabe as lojas. Quem tem uma só não precisa dizer, e o servidor recusa se faltar. */
  lojas: readonly { id: string; nome: string }[];
  /** As visitas que ainda não acabaram: o segundo toque não abre outra igual. */
  abertas?: readonly VisitaNoAlto[];
  /** O órgão de agora, quando é para corrigir. */
  agora?: Orgao;
  enviando?: boolean;
  erro?: string;
  voltarPara: string;
  aoEscolher: (orgao: Orgao, lojaId: string | null) => void;
  aoVerAVisita?: (id: string) => void;
  aoFechar: () => void;
}) {
  const [lojaId, setLojaId] = useState(lojas.length === 1 ? lojas[0].id : '');
  const [faltaLoja, setFaltaLoja] = useState(false);
  const campo = useRef<HTMLDivElement>(null);
  const perguntaDaLoja = lojas.length > 1;
  const erroDaLoja = faltaLoja && !lojaId ? 'Escolha a loja onde ele está.' : undefined;
  const escolher = (orgao: Orgao) => {
    if (perguntaDaLoja && !lojaId) {
      setFaltaLoja(true);
      campo.current?.querySelector('select')?.focus();
      return;
    }
    aoEscolher(orgao, lojaId || null);
  };
  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <div tabIndex={-1} data-foco-inicial className="space-y-4 text-sm outline-none">
        {aoVerAVisita && <AbertasNoAlto abertas={abertas} aoVer={aoVerAVisita} />}
        <p className={texto2}>{aviso}</p>
        {perguntaDaLoja && (
          <div ref={campo}>
            <Campo id="fiscal-visita-loja" rotulo="Em que loja" erro={erroDaLoja}>
              <Select id="fiscal-visita-loja" value={lojaId} onChange={(e) => setLojaId(e.target.value)} {...ligado('fiscal-visita-loja', { erro: erroDaLoja })}>
                <option value="">Escolha a loja</option>
                {lojas.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.nome}
                  </option>
                ))}
              </Select>
            </Campo>
          </div>
        )}
        <div role="group" aria-label="Quem veio" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {ORGAOS.map((o) => (
            <Button
              key={o.v}
              type="button"
              variant="outline"
              className={cn('h-auto min-h-14 justify-start whitespace-normal px-4 text-left text-base font-semibold', agora === o.v && 'border-primary bg-primary/10')}
              aria-pressed={agora ? agora === o.v : undefined}
              disabled={enviando}
              onClick={() => escolher(o.v)}
            >
              {o.rotulo}
            </Button>
          ))}
        </div>
        <RecadoDoErro erro={erro} />
      </div>
    </Gaveta>
  );
}
