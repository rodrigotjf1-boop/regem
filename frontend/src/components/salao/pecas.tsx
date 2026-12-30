'use client';

import { Faixa } from '@/components/financeiro/contas/pecas';
import { Selo, texto2 } from '@/components/ui/lista';
import { ApiError, handleApiError } from '@/lib/api';
import { DA_COBRANCA, DA_PLACA, type FaixaNaTela, type SituacaoDaCobranca, type SituacaoDaPlaca } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';

// AS PEÇAS DO SALÃO: o selo de cada situação, a faixa que a tela junta, a norma com a página dela e o que fazer quando alguém mudou no meio.

/** A faixa do alto recebe o foco quando o botão tocado some com a gravação. */
export const ID_DO_TITULO = 'salao-titulo';
export const ID_DAS_COBRANCAS = 'salao-cobrancas-titulo';

export const SeloDaPlaca = ({ situacao }: { situacao: SituacaoDaPlaca }) => (
  <Selo tom={DA_PLACA[situacao].tom} quebrar={situacao === 'conferindo'}>
    {DA_PLACA[situacao].rotulo}
  </Selo>
);
export const SeloDaCobranca = ({ situacao }: { situacao: SituacaoDaCobranca }) => <Selo tom={DA_COBRANCA[situacao].tom}>{DA_COBRANCA[situacao].rotulo}</Selo>;

export const AFaixa = ({ faixa }: { faixa: FaixaNaTela }) => (
  <Faixa tom={faixa.tom} titulo={faixa.titulo}>
    {faixa.texto}
  </Faixa>
);

/** O que a lei diz, com a norma. O endereço vem do servidor, conferido pela DMS. */
export function ALei({ regra }: { regra: { lei: string; norma: string; normaUrl: string | null } }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words">{regra.lei}</p>
      <p className={`break-words text-xs ${texto2}`}>
        {regra.normaUrl ? (
          <a href={regra.normaUrl} target="_blank" rel="noopener noreferrer" className="inline-block py-1 underline underline-offset-2">
            {regra.norma}
            <span className="sr-only"> (abre em outra aba)</span>
          </a>
        ) : (
          regra.norma
        )}
      </p>
    </div>
  );
}

/** Alguém mudou no meio, ou saiu da lista: o quadro fecha, a tela relê e o recado diz o que aconteceu. */
export function mudouNoMeio(e: ApiError, { reler, aoFechar }: { reler: () => void; aoFechar: () => void }): boolean {
  if (e.code !== 'MUDOU_NO_MEIO' && e.status !== 404) return false;
  toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
  aoFechar();
  reler();
  return true;
}
