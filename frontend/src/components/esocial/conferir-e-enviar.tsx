'use client';

import { useState } from 'react';
import type { EventoDoEsocial } from '@/lib/api-esocial';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { NOME_DO_EVENTO } from './estado-do-registro';

// "CONFERIR E ENVIAR" (protótipo, aba "eSocial", o diálogo "Enviar o registro de … ao eSocial?"): presidente ou gerente confere
// cada registro antes do envio (dado errado no registro é infração) — a caixa "Conferi" é obrigatória aqui E no servidor (o
// corpo leva `conferi: true`; sem ela, 400). O resumo é o que vai (o CPF só mascarado). Cada frase sai do que o servidor faz:
// assina pela DMS (`esocial-assinatura.ts`) e envia na hora (`EsocialEnvioService.enviar`).

export function ConferirEEnviar({
  nome,
  evento,
  resumo,
  aoFechar,
  aoEnviar,
}: {
  nome: string;
  evento: EventoDoEsocial;
  resumo: { rotulo: string; valor: string | null }[];
  aoFechar: () => void;
  /** `true` = o envio saiu (o diálogo fecha). */
  aoEnviar: () => Promise<boolean>;
}) {
  const [conferi, setConferi] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar() {
    setEnviando(true);
    const ok = await aoEnviar();
    setEnviando(false);
    if (ok) aoFechar();
  }

  return (
    <Dialogo
      titulo={`Enviar o registro de ${nome} ao eSocial?`}
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Voltar
          </Button>
          <Button type="button" disabled={!conferi || enviando} onClick={() => void enviar()}>
            {enviando ? 'Enviando…' : 'Enviar ao eSocial'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="m-0">
          Vai {NOME_DO_EVENTO[evento]}. A DMS assina em nome da empresa, pela procuração do e-CAC, e o Regem envia agora.
        </p>
        <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 rounded-md border border-border p-3 sm:grid-cols-[auto_minmax(0,1fr)]">
          {resumo
            .filter((r) => evento === 'S-2200' || !/^(Jornada)$/.test(r.rotulo))
            .map((r) => (
              <div key={r.rotulo} className="contents">
                <dt className={texto2}>{r.rotulo}</dt>
                <dd className="m-0 min-w-0 break-words font-semibold">{r.valor ?? '—'}</dd>
              </div>
            ))}
        </dl>
        <p className="m-0">Depois de aceito, o registro só muda por uma correção enviada ao eSocial. Quem faz a correção fica a confirmar com a contabilidade.</p>
        <label className="flex items-start gap-2 font-semibold">
          <input type="checkbox" checked={conferi} onChange={(e) => setConferi(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-primary" />
          <span>Conferi os dados com o documento de {nome} e com o contrato</span>
        </label>
      </div>
    </Dialogo>
  );
}
