'use client';

import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import type { LeituraDosEntregadores } from './use-entregadores';

const TITULO = 'Documento vencido ou faltando';

// O AJUSTE "DOCUMENTO VENCIDO OU FALTANDO" (frente 5 da contratação), no cartão do modelo de pagamento: o que o Regem faz quando a
// pasta do motofrete tem documento vencido ou que falta. Nasce em "Só avisar". Mora na nuvem e chega com a lista dos
// entregadores; sem a leitura, a tela diz que não leu e não deixa gravar por cima (V37).
export function AjusteDosDocumentos({
  leitura,
  travam,
  desligado,
  aoMudar,
}: {
  leitura: LeituraDosEntregadores;
  /** O que a pessoa escolheu e ainda não gravou (nulo = o que veio do servidor). */
  travam: boolean | null;
  desligado: boolean;
  aoMudar: (travam: boolean) => void;
}) {
  const { dados, estado, reler } = leitura;
  const valor = travam ?? dados?.documentosTravam ?? null;
  return (
    <div className="flex flex-col gap-1 text-sm sm:col-span-2">
      {NO_SERVIDOR_DA_LOJA ? (
        <span className="text-muted-foreground">{TITULO}</span>
      ) : (
        <label htmlFor="documentos-travam" className="text-muted-foreground">
          {TITULO}
        </label>
      )}
      {NO_SERVIDOR_DA_LOJA ? (
        <p className={`m-0 text-sm ${texto2}`}>
          Este ajuste fica no Regem na nuvem. Abra esta mesma tela por lá.
        </p>
      ) : (
        <Select
          id="documentos-travam"
          value={valor === null ? '' : valor ? 'travar' : 'avisar'}
          disabled={valor === null || desligado}
          aria-describedby="documentos-travam-dica"
          onChange={(e) => aoMudar(e.target.value === 'travar')}
        >
          {valor === null && <option value="">{estado === 'erro' ? 'Não deu para ler agora' : 'Lendo…'}</option>}
          <option value="avisar">Só avisar</option>
          <option value="travar">Travar a convocação e a oferta de pedido</option>
        </Select>
      )}
      <span id="documentos-travam-dica" className={`text-xs ${texto2}`}>
        Vale para a pasta do motofrete de quem entrega de moto. &quot;Só avisar&quot; mostra o que falta; &quot;Travar&quot; não deixa convocar o intermitente nem oferecer
        pedido ao MEI até o documento ser conferido.
      </span>
      {valor === null && estado === 'erro' && !NO_SERVIDOR_DA_LOJA && (
        <span>
          <Button type="button" variant="outline" size="sm" onClick={reler}>
            Tentar de novo
          </Button>
        </span>
      )}
    </div>
  );
}
