'use client';

import { useState } from 'react';
import { Faixa, Sinal } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import type { DocumentoDoMotofrete, ItemDaPasta, PastaDoMotofrete as Pasta, Veiculo } from '@/lib/api-entregadores';
import { DialogoDoDocumento } from './dialogo-do-documento';
import { diaDoInstante, nomeDoVeiculo } from './textos';
import { TITULO_DO_ITEM, faixasDaPasta, seloDaValidade, tituloDoItem, type DonoDaPasta } from './textos-da-pasta';

// A PASTA DO MOTOFRETE (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Entregadores"): os seis itens que a loja
// confere — do entregador ou do substituto do MEI —, as faixas do que vence, venceu ou falta, e o "Conferir" de cada um. A
// situação vem do servidor; a loja marca o que conferiu, com a validade e, se quiser, o arquivo.

const SINAL: Record<DocumentoDoMotofrete['situacao'], true | false | 'aviso'> = { em_dia: true, vencendo: 'aviso', vencido: false, falta: false };
const TOM = { em_dia: 'ok', vencendo: 'aviso', vencido: 'critico', falta: 'critico' } as const;

export function PastaDoMotofrete({
  colaboradorId,
  substitutoId,
  pasta,
  dono,
  veiculo,
  travam,
  desligado,
  aoMudar,
}: {
  colaboradorId: string;
  /** A pasta é a do substituto indicado pelo MEI. */
  substitutoId?: string;
  pasta: Pasta;
  dono: DonoDaPasta;
  veiculo: Veiculo;
  travam: boolean;
  /** A gaveta espera a leitura de agora: nada se grava em cima do que pode ter mudado. */
  desligado: boolean;
  aoMudar: () => void;
}) {
  const [aberto, setAberto] = useState<ItemDaPasta | null>(null);
  const documento = pasta.itens.find((i) => i.item === aberto) ?? null;

  if (pasta.situacao === 'nao_se_aplica')
    return (
      <p className={`m-0 break-words text-sm ${texto2}`}>
        A pasta do motofrete é de quem entrega de moto. O cadastro diz {nomeDoVeiculo(veiculo).toLowerCase()}.
      </p>
    );

  return (
    <div className="space-y-2">
      {faixasDaPasta(pasta, dono, travam).map((f) => (
        <Faixa key={f.titulo} tom={f.tom} titulo={f.titulo}>
          {f.texto}
        </Faixa>
      ))}
      <ul className="m-0 list-none space-y-2.5 p-0">
        {pasta.itens.map((d) => {
          const selo = seloDaValidade(d);
          const conferido = d.conferidoEm ? `Conferido em ${diaDoInstante(d.conferidoEm)}${d.conferidoPorNome ? ` por ${d.conferidoPorNome}` : ''}${d.temArquivo ? ' · com o arquivo' : ''}` : '';
          return (
            <li key={d.item} className="flex min-w-0 items-start gap-2" data-item-da-pasta={d.item}>
              <Sinal ok={SINAL[d.situacao]} />
              <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1.5">
                <span className="min-w-0 flex-1 basis-52 break-words">
                  {tituloDoItem(d)}
                  {TITULO_DO_ITEM[d.item]?.apoio && <span className={`block text-xs ${texto2}`}>{TITULO_DO_ITEM[d.item].apoio}</span>}
                  {conferido && <span className={`block text-xs ${texto2}`}>{conferido}</span>}
                </span>
                <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  {selo && (
                    <Selo tom={TOM[d.situacao]} quebrar>
                      {selo}
                    </Selo>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={desligado}
                    onClick={() => setAberto(d.item)}
                    aria-label={`${d.situacao === 'falta' ? 'Conferir' : 'Mudar'}: ${tituloDoItem(d)}`}
                  >
                    {d.situacao === 'falta' ? 'Conferir' : 'Mudar'}
                  </Button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      {documento && (
        <DialogoDoDocumento
          colaboradorId={colaboradorId}
          substitutoId={substitutoId}
          dono={dono}
          documento={documento}
          aoFechar={() => setAberto(null)}
          aoMudar={() => {
            setAberto(null);
            aoMudar();
          }}
        />
      )}
    </div>
  );
}
