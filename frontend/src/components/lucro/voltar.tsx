'use client';

import { useState } from 'react';
import { apiLucro } from '@/lib/api-lucro';
import { avisosDaPrevia, deParaPorLugar, escreveu, fraseDe, plural, porPrato, quando, textoDaVolta, type MudancaVista, type Textos } from '@/lib/lucro-do-prato';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { usePin } from '@/components/financeiro/contas/pin';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { DialogoDePrecos, EscrevaAFrase } from './dialogo-de-precos';
import { useEnvioDePrecos } from './envio';

// VOLTAR AO PREÇO DE ANTES (LP-5: por 30 dias): a mesma prévia e o mesmo PIN. O que mudou de novo depois, ou saiu do cardápio, não volta, e o
// diálogo diz por quê.

/** `pratos`: só alguns dos que mudaram juntos; sem eles, todos. `de`: o id de quem recebe o cursor no fim. */
export type AVoltar = { mudanca: string; pratos?: readonly string[]; de: string };

export function VoltarAoDeAntes({ alvo, textos, hoje, seguemOBalcao, aoFeito, aoReler, aoFechar }: {
  alvo: AVoltar;
  textos: Textos;
  hoje: string;
  seguemOBalcao: readonly string[];
  aoFeito: (m: MudancaVista) => void;
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const p = usePin(apiLucro.pin);
  const { l, carregar } = useLeitura(() => apiLucro.previaDaVolta(alvo.mudanca, alvo.pratos), 0, 'Não consegui ler esta mudança agora. Nenhum preço mudou.');
  const [frase, setFrase] = useState('');
  const [feito, setFeito] = useState<MudancaVista | null>(null);
  const r = l.tipo === 'ok' ? l.v : null;
  const gravar = r?.pratos.flatMap((x) => x.gravar) ?? [];
  const certa = fraseDe('voltar', r?.quantos ?? 0);
  const envio = useEnvioDePrecos({
    p, textos, enviar: (corpo) => apiLucro.voltar(alvo.mudanca, corpo), aoReler, aoRefazer: carregar,
    aoFeito: (x) => {
      setFeito(x);
      aoFeito(x);
    },
  });

  return (
    <DialogoDePrecos
      titulo="Voltar ao preço de antes"
      botao="Voltar o preço"
      oQue="Voltar o preço"
      p={p}
      envio={envio}
      feito={feito}
      textos={textos}
      hoje={hoje}
      voltarPara={alvo.de}
      pronto={!!r && gravar.length > 0 && (r.quantos === 1 || escreveu(frase, certa))}
      aoMandar={() => void envio.mandar(gravar, frase)}
      aoFechar={aoFechar}
    >
      {l.tipo === 'lendo' && <SkeletonList rows={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />}
      {r && (
        <>
          <p className="break-words">
            O preço mudou em {quando(r.em)}
            {r.quem ? `, por ${r.quem}` : ''}.
          </p>
          {gravar.length === 0 && <p className="break-words font-semibold">Nenhum preço desta mudança volta mais.</p>}
          {gravar.length > 0 && (
            <>
              <ul className="space-y-2">
                {r.pratos.map((x) => (
                  <li key={x.prato} className="min-w-0 rounded-lg border border-border p-3">
                    <b className="block break-words">{x.nome}</b>
                    {deParaPorLugar(x.gravar, textos).map((linha) => (
                      <span key={linha} className="block break-words">
                        {linha}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
              {r.volta !== null && <p className="break-words font-semibold">{textoDaVolta(r.volta)}, se vender igual.</p>}
              {avisosDaPrevia(r.pratos, textos, seguemOBalcao).map((x) => (
                <Faixa key={x} tom="aviso">
                  {x}
                </Faixa>
              ))}
            </>
          )}
          {r.ficam.length > 0 && (
            <div className={`space-y-1 ${texto2}`}>
              <p className="font-semibold">{plural(new Set(r.ficam.map((x) => x.prato)).size, 'produto fica', 'produtos ficam')} como está:</p>
              <ul className="list-disc space-y-1 pl-5">
                {porPrato(r.ficam).map((x) => (
                  <li key={x.prato} className="break-words">
                    {x.nome}. {[...new Set(x.precos.map((y) => y.porque).filter(Boolean))].join(' ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.quantos > 1 && <EscrevaAFrase id="lucro-frase" para="voltar" frase={certa} dita={frase} aoMudar={setFrase} />}
        </>
      )}
    </DialogoDePrecos>
  );
}
