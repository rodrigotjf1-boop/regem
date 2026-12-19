import type { EnvelopeDoContrato, GavetaDoContrato } from '@/lib/api-contrato';
import { texto2 } from '@/components/ui/lista';
import { FaixaDoContrato } from './faixa-do-contrato';

// "QUEM ASSINA" (protótipo `mockups/regem-contratacao-intermitente.html`, linhas 3031–3042): a pessoa e quem assina pela
// loja. Com o envelope montado, vale quem está NELE (o ajuste pode ter mudado depois); sem envelope, o do ajuste. Quem
// assina se escolhe em Pessoas › Contratação › Ajustes (a página não tem endereço para a parte: o texto aponta o caminho).

const PAPEL = { presidente: 'presidente', gerente: 'gerente da loja' } as const;

export function QuemAssina({ dados, env }: { dados: GavetaDoContrato; env: EnvelopeDoContrato | null }) {
  const doEnvelope = env?.assinante ?? null;
  const doAjuste = dados.assinante;
  const nome = doEnvelope?.nome ?? doAjuste?.nome ?? null;
  // O papel só se sabe de quem está no ajuste: o do envelope pode ter mudado de cargo depois.
  const papel = doAjuste && (!doEnvelope || doEnvelope.id === doAjuste.id) ? PAPEL[doAjuste.papel] : null;
  return (
    <div className="space-y-2">
      <dl className="m-0 space-y-2">
        <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)] sm:gap-3">
          <dt className={texto2}>A pessoa</dt>
          <dd className="m-0 min-w-0 break-words font-semibold">{dados.pessoa.nome ?? dados.pessoa.primeiroNome}</dd>
        </div>
        <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)] sm:gap-3">
          <dt className={texto2}>Pela loja</dt>
          <dd className="m-0 min-w-0 break-words font-semibold">{nome ? `${nome}${papel ? `, ${papel}` : ''}` : <span className={`font-normal ${texto2}`}>ninguém escolhido</span>}</dd>
        </div>
      </dl>
      {dados.assinanteNaoVale && !env && (
        <FaixaDoContrato tom="aviso" titulo="Quem assinava pela loja não pode mais">
          A pessoa escolhida saiu, mudou de cargo ou de loja. Escolha outra em Pessoas › Contratação › Ajustes antes de montar o envelope.
        </FaixaDoContrato>
      )}
      <p className={`m-0 text-xs ${texto2}`}>Quem assina pela loja se escolhe em Pessoas › Contratação › Ajustes.</p>
    </div>
  );
}
