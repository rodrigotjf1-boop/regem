'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { instanteEscrito, semNegrito } from '@/lib/para-voce';

// MISTER › JEITO E MEMÓRIA › "A IA escolhe o que vira mensagem", EM TESTE (fase AG2, passo 3; mig 595). Enquanto o teste está ligado, a
// IA lê cada aviso que o Mister mandou e anota o que ELA faria. Nada sai diferente. Aqui o presidente vê as escolhas sobre os avisos que
// chegaram a ELE — as de outra pessoa não aparecem (o servidor já não as manda).

type Destino = 'agora' | 'junto' | 'tela' | 'perguntar';
type Comparacao = 'acertou' | 'mandaria_demais' | 'calaria_demais' | 'sem_sinal';
interface Escolha {
  id: string;
  em: string;
  titulo: string;
  area: string | null;
  destino: Destino | null;
  motivo: string | null;
  pesou: string | null;
  importa: number | null;
  falha: string | null;
  comparacao: Comparacao | null;
}
interface Escolhas {
  ligado: boolean;
  dias: number;
  cortado: boolean;
  resumo: Record<Destino, number> & { total: number; semIa: number; mandaria_demais: number; calaria_demais: number };
  itens: Escolha[];
}

const DESTINO: Record<Destino, string> = { agora: 'mandaria na hora', junto: 'juntaria no resumo', tela: 'deixaria só na tela', perguntar: 'perguntaria se você quer' };
const FALHA: Record<string, string> = {
  teto_do_dia: 'O limite de gasto do dia acabou.',
  sem_credito: 'A chave de IA da empresa está sem crédito.',
  teto_atingido: 'A chave de IA da empresa chegou ao limite de gasto.',
  sem_chave: 'A empresa está sem chave de IA.',
  chave_recusada: 'A chave de IA da empresa foi recusada.',
  sem_fato: 'O aviso já não estava guardado.',
};
const COMPARACAO: Partial<Record<Comparacao, string>> = {
  acertou: 'Combina com o que você fez.',
  mandaria_demais: 'Você não quis este aviso: ela ia chamar à toa.',
  calaria_demais: 'Você usou este aviso: ela ia deixar passar.',
};

const avisos = (n: number) => (n === 1 ? '1 aviso' : `${n} avisos`);

/** O resumo em uma frase: só as partes que existem. */
export function resumoDasEscolhas(r: Escolhas['resumo'], dias: number): string {
  if (!r.total) return `Nenhum aviso lido nos últimos ${dias} dias. A leitura roda a cada 5 minutos, sobre os avisos que chegaram a você.`;
  const partes = (['agora', 'junto', 'tela', 'perguntar'] as const).filter((d) => r[d]).map((d) => `${DESTINO[d]} ${r[d]}`);
  if (r.semIa) partes.push(`não leu ${r.semIa}`);
  return `De ${avisos(r.total)} nos últimos ${dias} dias, ela ${partes.join(', ')}.`;
}

/** O que dá para aprender do teste, só quando a pessoa fez alguma coisa com o aviso. */
export function errosDasEscolhas(r: Escolhas['resumo']): string | null {
  const partes: string[] = [];
  if (r.calaria_demais) partes.push(`deixaria passar ${avisos(r.calaria_demais)} que você usou`);
  if (r.mandaria_demais) partes.push(`chamaria à toa em ${avisos(r.mandaria_demais)} que você não quis`);
  return partes.length ? `Pelo que você fez depois, ela ${partes.join(' e ')}.` : null;
}

export function EscolhasDaIa() {
  const [d, setD] = useState<Escolhas | null>(null);
  const [erro, setErro] = useState(false);
  const [aberta, setAberta] = useState(false);
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    setErro(false);
    void leitura(() => api.get('/mister/para-voce/decisoes') as Promise<Escolhas>, setD, () => setErro(true));
  }, [leitura]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  const erros = d ? errosDasEscolhas(d.resumo) : null;
  return (
    <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-escolhas">
      <div>
        <h2 id="t-escolhas" className="font-display text-xl font-bold">
          O que a IA faria com os seus avisos
        </h2>
        <p className={`max-w-[72ch] text-sm ${texto2}`}>Em teste: os avisos continuam saindo como antes. Só você vê as escolhas sobre os seus.</p>
      </div>
      {erro && !d && (
        <div role="alert" className="text-sm">
          <p>Não consegui ler as escolhas agora.</p>
          <Button type="button" variant="outline" className="mt-2" onClick={ler}>
            Tentar de novo
          </Button>
        </div>
      )}
      {!d && !erro && <SkeletonList rows={1} />}
      {d && (
        <>
          <p className="max-w-[72ch] text-sm">{resumoDasEscolhas(d.resumo, d.dias)}</p>
          {erros && <p className="max-w-[72ch] text-sm font-semibold">{erros}</p>}
          {d.itens.length > 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                ler();
                setAberta(true);
              }}
            >
              Ver o que ela faria
            </Button>
          )}
        </>
      )}
      {aberta && d && (
        <Gaveta titulo="O que a IA faria" aoFechar={() => setAberta(false)} media fecharNoFundo>
          <p className={`mb-3 text-sm ${texto2}`}>
            {erro
              ? 'Não consegui atualizar agora. Esta é a última leitura.'
              : d.cortado
                ? `As ${d.itens.length} mais novas dos últimos ${d.dias} dias. O resumo conta todas.`
                : `Os últimos ${d.dias} dias, a mais nova primeiro.`}
          </p>
          <ul className="space-y-2" aria-label="As escolhas da IA">
            {d.itens.map((i) => (
              <li key={i.id} className="rounded-lg border border-border p-3 text-sm">
                <p className="break-words font-semibold">{semNegrito(i.titulo)}</p>
                <p className={`text-xs ${texto2}`}>
                  {instanteEscrito(i.em)}
                  {i.area ? ` · ${i.area}` : ''}
                </p>
                <p className="mt-2 break-words">
                  <strong>{i.destino ? `Ela ${DESTINO[i.destino]}.` : 'Ela não leu este.'}</strong> {i.destino ? (i.motivo ?? '') : (FALHA[i.falha ?? ''] ?? 'A IA não respondeu. O aviso saiu como sempre.')}
                </p>
                {i.pesou && <p className={`mt-1 break-words text-xs ${texto2}`}>Pesou o que você disse: “{i.pesou}”</p>}
                {i.comparacao && COMPARACAO[i.comparacao] && <p className="mt-1 break-words text-xs font-semibold">{COMPARACAO[i.comparacao]}</p>}
              </li>
            ))}
          </ul>
        </Gaveta>
      )}
    </Card>
  );
}
