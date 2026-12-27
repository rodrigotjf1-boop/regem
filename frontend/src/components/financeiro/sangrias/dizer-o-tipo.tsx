'use client';

import { useState } from 'react';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import type { Sangria, TipoDeSangria } from '@/lib/sangrias';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';

/** Diz ou muda o tipo de uma sangria já feita (SG-6). O caixa daquele dia não muda. */
export function DizerOTipo({ sangria, valor, tipos, gravar, aoVerTipos, aoFechar, voltarPara }: {
  sangria: Sangria;
  /** Nulo = o perfil não vê valores. */
  valor: string | null;
  /** Nulo = a lista de tipos ainda não foi lida. */
  tipos: TipoDeSangria[] | null;
  /** Devolve o motivo da recusa; vazio = gravou. */
  gravar: (tipoId: string) => Promise<string>;
  aoVerTipos: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState('');
  const marcado = escolhido ?? sangria.tipoId;
  // O tipo fora de uso só aparece se já for o desta sangria.
  const opcoes = (tipos ?? []).filter((t) => t.ativo || t.id === sangria.tipoId);

  async function salvar() {
    if (!marcado || gravando) return;
    setGravando(true);
    setErro('');
    const motivo = await gravar(marcado);
    setGravando(false);
    if (motivo) {
      setErro(motivo);
      setEscolhido(null);
      return;
    }
    toast.success('Tipo guardado.');
    aoFechar();
  }

  return (
    <Dialogo
      titulo={sangria.tipoId ? 'Mudar o tipo' : 'Dizer o tipo'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>Cancelar</Button>
          <Button type="button" onClick={() => void salvar()} disabled={gravando || !marcado || marcado === sangria.tipoId}>
            {gravando ? 'Guardando…' : 'Guardar o tipo'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {valor && <><b className="whitespace-nowrap font-mono">{valor}</b>{' '}</>}
          {[dataHoraNaLoja(sangria.em), sangria.caixa, sangria.quem].filter(Boolean).join(' · ')}
        </p>
        <p className={texto2}>{sangria.texto ? <>Quem retirou escreveu: <b className="break-words text-foreground">{sangria.texto}</b></> : 'Quem retirou não escreveu o motivo.'}</p>
        {tipos === null ? (
          <p role="alert">Não deu para ler os tipos de sangria. Feche e tente de novo.</p>
        ) : opcoes.length === 0 ? (
          <div className="space-y-2">
            <p>Ainda não há nenhum tipo cadastrado.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => { aoFechar(); aoVerTipos(); }}>Cadastrar os tipos</Button>
          </div>
        ) : (
          <div role="group" aria-labelledby="dizer-tipo-para-que">
            <p id="dizer-tipo-para-que" className="mb-1 font-semibold">Para que foi este dinheiro?</p>
            <div className="flex flex-wrap gap-2">
              {opcoes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={t.id === marcado}
                  onClick={() => setEscolhido(t.id)}
                  className={`min-h-11 max-w-full rounded-lg border px-3 py-1.5 text-left [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${t.id === marcado ? 'border-primary bg-primary/10 font-semibold' : 'border-border'}`}
                >
                  {t.nome}
                  <span className={`block text-xs font-normal ${texto2}`}>{t.contaComoGasto ? t.grupo : 'Não é gasto'}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {erro && <p role="alert" className="font-semibold text-destructive">{erro}</p>}
      </div>
    </Dialogo>
  );
}
