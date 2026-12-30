'use client';

import { useMemo, useState } from 'react';
import { apiLucro } from '@/lib/api-lucro';
import { diaBr } from '@/lib/conciliacao';
import {
  avisosDaPrevia, deParaPorLugar, escreveu, fraseDe, haQuanto, marcados, plural, textoDaInflacao, textoDaVolta, type MudancaVista, type Textos,
} from '@/lib/lucro-do-prato';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { usePin } from '@/components/financeiro/contas/pin';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { DialogoDePrecos, EscrevaAFrase } from './dialogo-de-precos';
import { useEnvioDePrecos } from './envio';
import { ID_DA_LISTA } from './lista-de-pratos';

// O REAJUSTE DO ANO (LP-6 e LP-8): os produtos que não sobem há um ano, com o preço pela inflação de comer fora. Todos vêm marcados; a pessoa
// tira os que não quer. São vários de uma vez: além do PIN, ela escreve "mudar" e o número.

export function Reajuste({ textos, hoje, seguemOBalcao, aoFeito, aoReler, aoFechar }: {
  textos: Textos;
  hoje: string;
  seguemOBalcao: readonly string[];
  aoFeito: (m: MudancaVista) => void;
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const p = usePin(apiLucro.pin);
  const { l, carregar } = useLeitura(apiLucro.reajuste, 0, 'Não consegui ler o reajuste agora. Nenhum preço mudou.');
  // Guarda os que a pessoa TIROU: o produto que aparecer numa releitura entra marcado, como os outros.
  const [fora, setFora] = useState<ReadonlySet<string>>(new Set());
  const [frase, setFrase] = useState('');
  const [feito, setFeito] = useState<MudancaVista | null>(null);
  const r = l.tipo === 'ok' ? l.v : null;
  const quais = useMemo(() => new Set((r?.pratos ?? []).map((x) => x.prato).filter((id) => !fora.has(id))), [r, fora]);
  const m = marcados(r?.pratos ?? [], quais);
  const certa = fraseDe('mudar', m.quantos);

  const envio = useEnvioDePrecos({
    p, textos, enviar: apiLucro.mudar, aoReler, aoRefazer: carregar,
    aoFeito: (x) => {
      setFeito(x);
      aoFeito(x);
    },
  });
  const marcar = (id: string, sim: boolean) => {
    setFora((antes) => {
      const depois = new Set(antes);
      if (sim) depois.delete(id);
      else depois.add(id);
      return depois;
    });
    envio.limpar();
  };

  return (
    <DialogoDePrecos
      titulo="Reajustar os que não sobem há um ano"
      botao="Mudar"
      oQue="Mudar o preço"
      p={p}
      envio={envio}
      feito={feito}
      textos={textos}
      hoje={hoje}
      voltarPara={ID_DA_LISTA}
      pronto={!!r && m.gravar.length > 0 && (m.quantos === 1 || escreveu(frase, certa))}
      aoMandar={() => void envio.mandar(m.gravar, frase)}
      aoFechar={aoFechar}
    >
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />}
      {r && !r.inflacao && <p className="break-words">Ainda não li a inflação de comer fora no IBGE. Assim que ela chegar, os preços novos aparecem aqui.</p>}
      {r?.inflacao && r.pratos.length === 0 && <p className="break-words">Nenhum produto está há um ano sem subir.</p>}
      {r?.inflacao && r.pratos.length > 0 && (
        <>
          <p className="break-words">Não sobem há um ano ou mais. {textoDaInflacao(r.inflacao)}</p>
          <fieldset className="space-y-2" disabled={envio.indo}>
            <legend className="sr-only">Os produtos a mudar</legend>
            {r.pratos.map((x) => (
              <Marca key={x.prato} id={`lucro-reajuste-${x.prato}`} marcada={quais.has(x.prato)} aoMudar={(sim) => marcar(x.prato, sim)}>
                <span className="block break-words">{x.nome}</span>
                <span className="block break-words font-normal">
                  {deParaPorLugar(x.gravar, textos).map((linha) => (
                    <span key={linha} className="block">
                      {linha}
                    </span>
                  ))}
                  <span className={`block text-xs ${texto2}`}>
                    Há {haQuanto(x.preco)}
                    {x.volta !== null && `. ${textoDaVolta(x.volta)}`}
                  </span>
                </span>
              </Marca>
            ))}
          </fieldset>
          <p role="status" className="break-words font-semibold">
            {m.quantos === 0 ? 'Nenhum produto marcado.' : `${plural(m.quantos, 'produto marcado', 'produtos marcados')}. ${textoDaVolta(m.volta)}, se vender igual.`}
          </p>
          {avisosDaPrevia(r.pratos.filter((x) => quais.has(x.prato)), textos, seguemOBalcao).map((x) => (
            <Faixa key={x} tom="aviso">
              {x}
            </Faixa>
          ))}
          <p className={`break-words ${texto2}`}>O preço muda em todos os lugares, com a mesma conta. Dá para voltar até {diaBr(r.voltaAte, hoje)}.</p>
          {m.quantos > 1 && <EscrevaAFrase id="lucro-frase" para="mudar" frase={certa} dita={frase} aoMudar={setFrase} />}
        </>
      )}
    </DialogoDePrecos>
  );
}
