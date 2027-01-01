'use client';

import { useState } from 'react';
import { BotaoDaLinha, Dica, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import type { ApiError } from '@/lib/api';
import { TIPOS_DA_FOTO, type AbaDasFotos, type FeitoNasFotos, type FotoCerta } from '@/lib/padrao-por-foto';
import { toast } from '@/lib/toast';
import { CopiarACerta, GuardarACerta, PararDeConferir } from './guardar-a-certa';
import { FotoComLegenda, mudouNaFoto } from './pecas';

// AS FOTOS CERTAS DA CASA: uma por tarefa, em cada loja, com os pontos dela. Trocar, copiar para outra loja e parar de conferir saem daqui.

const CORPO = 'fotos-certas';

export function AsFotosCertas({ aba, voltarPara, aoFechar, aoMudar, aoCriar }: { aba: AbaDasFotos; voltarPara: string; aoFechar: () => void; aoMudar: () => void; aoCriar: (() => void) | null }) {
  const [aberto, setAberto] = useState<{ o: 'trocar' | 'copiar' | 'parar'; certa: FotoCerta } | null>(null);
  const fechar = () => setAberto(null);
  const gravou = (r: FeitoNasFotos) => {
    fechar();
    toast.success(r.feito);
    aoMudar();
  };
  const doQuadro = { voltarPara: CORPO, aoFechar: fechar, aoGravar: gravou, aoErro: (e: ApiError) => mudouNaFoto(e, { aoFechar: fechar, reler: aoMudar }) };
  const tipo = (c: FotoCerta) => TIPOS_DA_FOTO.find((t) => t.v === c.tipo)?.rotulo ?? '';
  return (
    <>
      <Gaveta
        titulo="As fotos certas"
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {aoCriar && (
              <Button type="button" onClick={aoCriar}>
                Nova foto certa
              </Button>
            )}
          </>
        }
      >
        <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none">
          <Dica>Cada uma é de uma tarefa, naquela loja. A foto que chega na tarefa é comparada com ela.</Dica>
          {aba.certas.length === 0 && <p className="text-sm">Nenhuma foto certa agora.</p>}
          <ul className={LINHAS}>
            {aba.certas.map((c) => (
              <li key={c.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="w-32 flex-none">
                    <FotoComLegenda url={c.url} legenda={`De ${c.desde}`} />
                  </div>
                  <div className="min-w-0 flex-1 basis-52 space-y-1 text-sm">
                    <b className="block break-words">{c.nome}</b>
                    <span className={`block break-words ${texto2}`}>{[tipo(c), aba.lojas.length > 1 ? c.loja : '', `na tarefa "${c.tarefa}"`].filter(Boolean).join(', ')}</span>
                    <ul className="list-disc pl-5">
                      {c.pontos.map((p) => (
                        <li key={p} className="break-words">
                          {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                {aba.podeGravar && (
                  <div className="flex flex-wrap gap-2">
                    <BotaoDaLinha rotulo="Trocar" de={`${c.nome}, ${c.loja}`} aoClicar={() => setAberto({ o: 'trocar', certa: c })} />
                    {aba.lojas.length > 1 && <BotaoDaLinha rotulo="Copiar para outra loja" de={`${c.nome}, ${c.loja}`} aoClicar={() => setAberto({ o: 'copiar', certa: c })} />}
                    <BotaoDaLinha rotulo="Parar de conferir" de={`${c.nome}, ${c.loja}`} aoClicar={() => setAberto({ o: 'parar', certa: c })} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Gaveta>
      {aberto?.o === 'trocar' && <GuardarACerta lojas={aba.lojas} lojaInicial={aberto.certa.lojaId} certa={aberto.certa} {...doQuadro} />}
      {aberto?.o === 'copiar' && <CopiarACerta certa={aberto.certa} lojas={aba.lojas} {...doQuadro} />}
      {aberto?.o === 'parar' && <PararDeConferir certa={aberto.certa} {...doQuadro} />}
    </>
  );
}
