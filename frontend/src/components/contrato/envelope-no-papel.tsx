'use client';

import type { EnvelopeDoContrato } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { quandoCurto } from '@/components/admissao/textos';
import { FaixaDoContrato } from './faixa-do-contrato';
import { comQuando, primeiroDe } from './textos-do-contrato';
import type { AcoesDoContrato } from './use-acoes-do-contrato';

// "ASSINAR NO PAPEL" (protótipo `mockups/regem-contratacao-intermitente.html`, linhas 3043–3068): pronto → os três passos e
// "Imprimir o envelope"; impresso → a faixa de aviso com "Anexar o papel assinado" e "Imprimir de novo"; anexado → a faixa
// de ok. Sempre a dica do TRT-18 (a assinatura escaneada colada num PDF não vale).

export function EnvelopeNoPapel({
  env,
  quem,
  quemLoja,
  acoes,
  aoAnexar,
  aoVoltar,
  comDica = true,
}: {
  env: EnvelopeDoContrato;
  quem: string;
  quemLoja: string;
  acoes: AcoesDoContrato;
  aoAnexar: () => void;
  aoVoltar: () => void;
  /** A dica do TRT-18 (uma vez por gaveta: o termo no papel não repete). */
  comDica?: boolean;
}) {
  const termo = env.tipo === 'termo_imagem';
  const oQueFicou = termo
    ? 'O termo fica guardado com a admissão; ele não muda a lista do que falta.'
    : 'Na lista do que falta, o contrato e a declaração do vale-transporte ficaram feitos.';
  return (
    <div className="space-y-3">
      {env.situacao === 'pronto' && (
        <>
          <ol className="m-0 list-decimal space-y-1 pl-5">
            <li>Imprima {termo ? 'o termo' : 'o envelope'}.</li>
            <li>
              {quem} e {quemLoja} assinam à mão.
            </li>
            <li>Anexe aqui a foto ou o PDF do papel assinado e guarde o papel na loja.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={acoes.ocupado} onClick={() => acoes.imprimir(env)}>
              {termo ? 'Imprimir o termo' : 'Imprimir o envelope'}
            </Button>
          </div>
        </>
      )}

      {env.situacao === 'impresso' && (
        <>
          <FaixaDoContrato tom="aviso" titulo={`${comQuando('Impresso', quandoCurto(env.impressoEm))}${env.impressoPorNome ? `, por ${primeiroDe(env.impressoPorNome)}` : ''}`}>
            Depois que {quem} e {quemLoja} assinarem, anexe a cópia.
            {termo ? ' O termo é opcional: ele não trava nada.' : ' Até lá, o contrato segue em falta na admissão.'}
          </FaixaDoContrato>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={acoes.ocupado} onClick={aoAnexar}>
              {termo ? 'Anexar o termo assinado' : 'Anexar o papel assinado'}
            </Button>
            <Button type="button" variant="outline" disabled={acoes.ocupado} onClick={() => acoes.imprimir(env)}>
              Imprimir de novo
            </Button>
          </div>
        </>
      )}

      {env.situacao === 'anexado' && (
        <>
          <FaixaDoContrato tom="ok" titulo="Assinado no papel e anexado">
            {comQuando('A cópia foi anexada', quandoCurto(env.anexadoEm))}
            {env.anexadoPorNome ? `, por ${primeiroDe(env.anexadoPorNome)}` : ''}. {oQueFicou} Guarde o papel na loja.
          </FaixaDoContrato>
          <div className="flex flex-wrap gap-2">
            {env.temArquivo && (
              <Button type="button" variant="outline" disabled={acoes.ocupado} onClick={() => void acoes.baixarCopia(env)}>
                Baixar a cópia anexada
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={aoVoltar}>
              Ver a lista do que falta
            </Button>
          </div>
        </>
      )}

      {comDica && (
        <p className={`m-0 text-xs ${texto2}`}>
          Nunca cole a imagem de uma assinatura num PDF: o Tribunal Regional do Trabalho de Goiás (TRT-18) tratou a assinatura escaneada como se não houvesse
          assinatura (Tema 51, 07/04/2026).
        </p>
      )}
    </div>
  );
}
