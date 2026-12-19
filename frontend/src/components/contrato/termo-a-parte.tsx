'use client';

import type { EnvelopeDoContrato, GavetaDoContrato } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { EnvelopeNoPapel } from './envelope-no-papel';
import { EnvelopePelaInternet } from './envelope-pela-internet';
import { PODE_CANCELAR, primeiroDe, seloDoEnvelope } from './textos-do-contrato';
import type { AcoesDoContrato } from './use-acoes-do-contrato';

// "À PARTE, OPCIONAL" (protótipo `mockups/regem-contratacao-intermitente.html`, linhas 3017–3029): o termo de uso de imagem
// e voz, num envelope separado — recusar não trava nada (CI-19). Ele segue o mesmo caminho do contrato (papel ou internet),
// com o mesmo jeito de assinar; só aparece quando a pessoa pediu o termo no link ou quando já há um termo.

export function TermoAParte({
  dados,
  termo,
  encerrada,
  internetVale,
  acoes,
  aoAnexar,
  aoCancelar,
  aoVoltar,
}: {
  dados: GavetaDoContrato;
  termo: EnvelopeDoContrato | null;
  encerrada: boolean;
  internetVale: boolean;
  acoes: AcoesDoContrato;
  aoAnexar: (env: EnvelopeDoContrato) => void;
  aoCancelar: (env: EnvelopeDoContrato) => void;
  aoVoltar: () => void;
}) {
  const quem = dados.pessoa.primeiroNome;
  const quemLoja = primeiroDe(termo?.assinante?.nome ?? dados.assinante?.nome);
  const selo = seloDoEnvelope(termo);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-2">
        <p className="m-0 min-w-0 flex-1 basis-60">
          <b className="block">Termo de uso de imagem e voz</b>
          <span className={texto2}>
            {dados.termoPedido ? `${quem} pediu o termo no link. ` : ''}Vai num envelope separado: recusar não trava nada (CI-19).
          </span>
        </p>
        {termo && (
          <Selo tom={selo.tom} quebrar>
            {selo.texto}
          </Selo>
        )}
      </div>

      {termo ? (
        termo.modo === 'papel' ? (
          <EnvelopeNoPapel env={termo} quem={quem} quemLoja={quemLoja} acoes={acoes} aoAnexar={() => aoAnexar(termo)} aoVoltar={aoVoltar} comDica={false} />
        ) : (
          <EnvelopePelaInternet
            env={termo}
            quem={quem}
            quemLoja={quemLoja}
            prazoDias={dados.prazoDias}
            internetVale={internetVale}
            acoes={acoes}
            aoVoltar={aoVoltar}
          />
        )
      ) : encerrada ? null : dados.faltaParaOTermo.length ? (
        <div className="space-y-1.5">
          <p className="m-0">Antes de montar o termo, falta:</p>
          <ul className="m-0 list-disc space-y-1 pl-5">
            {dados.faltaParaOTermo.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={acoes.ocupado} onClick={() => void acoes.montar('termo_imagem')}>
            Montar o termo
          </Button>
        </div>
      )}

      {termo && !encerrada && PODE_CANCELAR.includes(termo.situacao) && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={acoes.ocupado} onClick={() => aoCancelar(termo)}>
            Cancelar o termo
          </Button>
        </div>
      )}
    </div>
  );
}
