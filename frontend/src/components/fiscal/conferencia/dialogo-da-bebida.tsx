'use client';

import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, brl, texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { TOM_DA_BEBIDA, ncmComPontos, type BebidaEmJaneiro } from '@/lib/conferencia-fiscal';
import { Faixa } from './faixa';
import { Fontes } from './fontes';

/** "A bebida vendida de 01 a 22/12": cada bebida, o que ela tinha de desconto e a pergunta ao contador. Só leitura: nada é marcado. */
export function DialogoDaBebida({ d: doServidor, aoFechar }: { d: Extract<BebidaEmJaneiro, { aplica: true }>; aoFechar: () => void }) {
  const [d] = useState(doServidor);
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');
  const baixar = async () => {
    if (baixando) return;
    setBaixando(true);
    setErro('');
    try {
      const { blob, nome } = await apiConferenciaFiscal.planilhaDasBebidas();
      baixarAnexo(blob, nome);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui baixar a planilha agora.'));
    } finally {
      setBaixando(false);
    }
  };
  const comprido = 'h-auto min-h-11 whitespace-normal';
  return (
    <Dialogo
      titulo={`A bebida vendida ${d.periodo.texto}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" variant="outline" className={comprido} disabled={baixando} onClick={() => void baixar()}>
            {baixando ? 'Baixando…' : 'Baixar a planilha'}
          </Button>
          <a href={d.whatsapp} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: comprido })}>
            Perguntar ao contador
            <span className="sr-only"> (abre o WhatsApp em outra aba)</span>
          </a>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <ul aria-label="Bebidas vendidas" className="divide-y divide-border rounded-md border border-border">
          {d.itens.map((b) => (
            <li key={b.id} className="space-y-1 px-3 py-2">
              <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-40">
                  <b className="block break-words">{b.nome}</b>
                  <span className={`block text-xs ${texto2}`}>{b.ncm ? `NCM ${ncmComPontos(b.ncm)}` : 'Sem NCM'}</span>
                </span>
                <Selo tom={TOM_DA_BEBIDA[b.situacao]}>{b.rotulo}</Selo>
              </span>
              <span className="block">
                Vendeu <span className="font-mono">{brl(b.vendaCentavos / 100)}</span>
                {b.impostoCentavos != null && (
                  <>
                    {' · '}imposto a mais <span className="font-mono">{brl(b.impostoCentavos / 100)}</span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <div className="space-y-1">
          <p>{d.nota.texto}</p>
          <Fontes fontes={d.nota.fontes} />
        </div>
        <div className="space-y-1">
          <label htmlFor="bebida-pergunta" className="text-sm font-medium text-foreground">
            A pergunta{d.contador ? ` para ${d.contador}` : ' ao contador'}
          </label>
          <textarea
            id="bebida-pergunta"
            readOnly
            rows={4}
            value={d.pergunta}
            className="w-full rounded-md border border-input bg-secondary px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className={texto2}>O WhatsApp abre com a pergunta escrita. Baixe a planilha antes e anexe na conversa.</p>
        </div>
        {erro && <Faixa tom="critico" texto={erro} alerta />}
      </div>
    </Dialogo>
  );
}
