'use client';

import type { EnvelopeDoContrato, GavetaDoContrato } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { quandoCurto } from '@/components/admissao/textos';
import { comQuando } from './textos-do-contrato';
import type { AcoesDoContrato } from './use-acoes-do-contrato';

// "NO ENVELOPE (ASSINA TUDO DE UMA VEZ)" (protótipo `mockups/regem-contratacao-intermitente.html`, linhas 3000–3016): os
// documentos do envelope, na ordem, como o servidor montou (o resumo de cada um; nunca o CPF), com "Ler o contrato". Sem
// envelope: o que falta para montar (a lista do servidor, sem a tela calcular — V74) ou "Montar o envelope".

export function NoEnvelope({
  dados,
  env,
  encerrada,
  acoes,
}: {
  dados: GavetaDoContrato;
  env: EnvelopeDoContrato | null;
  encerrada: boolean;
  acoes: AcoesDoContrato;
}) {
  if (!env) {
    if (encerrada) return <p className={`m-0 ${texto2}`}>A admissão foi encerrada: nenhum envelope se monta.</p>;
    if (dados.faltaParaMontar.length) {
      return (
        <div className="space-y-1.5">
          <p className="m-0">Antes de montar o envelope, falta:</p>
          <ul className="m-0 list-disc space-y-1 pl-5">
            {dados.faltaParaMontar.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      );
    }
    const outros = ['na declaração do vale-transporte', ...(dados.regrasDaLoja ? ['no regulamento interno da loja'] : []), ...(dados.uniformeDaLoja ? ['no termo do uniforme'] : [])];
    const noEnvelope = outros.length === 1 ? ` e ${outros[0]}` : `, ${outros.slice(0, -1).join(', ')} e ${outros.at(-1)}`;
    return (
      <div className="space-y-2">
        <p className="m-0">
          O Regem junta os dados da admissão no contrato{noEnvelope}. Cada documento termina com o aviso de que a pessoa leu, entendeu e concorda. Montado, o texto não muda: se algo mudar na admissão, cancele e monte de novo.
        </p>
        {!dados.regrasDaLoja && (
          <p className={`m-0 text-xs ${texto2}`}>
            A loja ainda não escreveu o regulamento interno: o envelope sai sem ele. O texto se escreve em Pessoas › Contratação › Ajustes.
          </p>
        )}
        {dados.uniformeDaLoja === false && (
          <p className={`m-0 text-xs ${texto2}`}>
            A loja ainda não escreveu o uniforme: o envelope sai sem o termo dele. As peças se escrevem em Pessoas › Contratação › Ajustes.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={acoes.ocupado} onClick={() => void acoes.montar('admissao')}>
            Montar o envelope
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ol className="m-0 list-none space-y-2 p-0">
        {env.resumo.map((d, n) => (
          <li key={d.codigo} className="flex gap-3">
            <span aria-hidden="true" className="grid h-6 w-6 flex-none place-items-center rounded-full bg-secondary font-mono text-xs font-bold">
              {n + 1}
            </span>
            <div className="min-w-0 flex-1">
              <b className="block">{d.titulo}</b>
              <span className={`break-words ${texto2}`}>{d.detalhe}</span>
              {d.codigo === 'contrato' && (
                <div className="mt-1">
                  <Button type="button" variant="ghost" size="sm" disabled={acoes.ocupado} onClick={() => acoes.lerPdf(env)}>
                    Ler o contrato
                  </Button>
                </div>
              )}
              {d.codigo === 'uniforme' && (
                <div className="mt-1">
                  <Button type="button" variant="ghost" size="sm" disabled={acoes.ocupado} onClick={() => acoes.abrirFichaDoUniforme(env)}>
                    Imprimir a ficha de entregas
                  </Button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {(env.situacao === 'pronto' || env.situacao === 'rascunho') && env.criadoEm && (
        <p className={`m-0 text-xs ${texto2}`}>
          {comQuando('Montado', quandoCurto(env.criadoEm))}, com os dados daquele momento. Se algo mudou na admissão, cancele e monte de novo.
        </p>
      )}
      <p className={`m-0 text-xs ${texto2}`}>
        O mesmo envelope serve ao contrato CLT 12x36 ou 5x2. Fora do envelope, pelo WhatsApp da loja: o aceite de cada convocação e a ciência de cada recibo.
      </p>
    </div>
  );
}
