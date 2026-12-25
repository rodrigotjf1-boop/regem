'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { dataBr, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { TETO_DA_BUSCA, opcoesDoNcm, quemUsaONcm, type BuscaDoNcm, type NcmAchado } from '@/lib/conferencia-fiscal';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';

/** "Qual é o NCM?": a busca na tabela oficial, com os que a casa já usa na frente. Só leva à correção o código que a pessoa escolheu. */
export function EscolherNcm({ id, produtoId, escolhido, aoEscolher }: {
  id: string;
  produtoId: string;
  escolhido: NcmAchado | null;
  aoEscolher: (n: NcmAchado) => void;
}) {
  const [busca, setBusca] = useState('');
  // O texto fica junto do que ele achou: a legenda fala da busca LIDA, nunca da que ainda está sendo digitada (V64).
  const [lida, setLida] = useState<{ texto: string; achados: BuscaDoNcm } | null>(null);
  const [erro, setErro] = useState('');
  const [procurando, setProcurando] = useState(true);
  const leitura = useRef(soAMaisNova()).current;

  const ler = useCallback(
    (texto: string) => {
      setErro('');
      setProcurando(true);
      void leitura(
        () => apiConferenciaFiscal.ncm(texto, produtoId),
        (achados) => setLida({ texto, achados }),
        (e) => setErro(handleApiError(e, 'Não consegui buscar os códigos agora.')),
        () => setProcurando(false),
      );
    },
    [leitura, produtoId],
  );
  const texto = busca.trim();
  useEffect(() => {
    const espera = setTimeout(() => ler(texto), texto ? 300 : 0);
    return () => clearTimeout(espera);
  }, [texto, ler]);
  useEffect(() => () => leitura.invalidar(), [leitura]);

  const achados = lida?.achados;
  const opcoes = lida ? opcoesDoNcm(lida.achados, lida.texto, escolhido) : [];

  return (
    <fieldset className="min-w-0 space-y-3" data-escolher-ncm>
      <legend className="font-display text-base font-semibold">Qual é o NCM?</legend>
      <p>Os códigos vêm da tabela oficial. Em dúvida, mande ao contador antes.</p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-busca`}>Buscar pelo nome ou pelo número</Label>
        <Input
          id={`${id}-busca`}
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          maxLength={TETO_DA_BUSCA}
          autoComplete="off"
          placeholder="Por exemplo: refrigerante"
          data-foco-inicial
        />
      </div>

      {erro ? (
        <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2">
          <p className="break-words">{erro}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => ler(texto)}>
            Tentar de novo
          </Button>
        </div>
      ) : !lida || !achados ? (
        <SkeletonList rows={3} />
      ) : (
        <>
          <p role="status" className={texto2}>
            {procurando
              ? 'Procurando…'
              : achados.itens.length
                ? lida.texto
                  ? `Achados com "${lida.texto}":`
                  : 'Os que a casa já usa:'
                : lida.texto
                  ? `Nada achado com "${lida.texto}".`
                  : 'A casa ainda não usa nenhum NCM. Procure pelo nome ou pelo número.'}
          </p>
          {opcoes.length > 0 && (
            <div className="max-h-72 space-y-2 overflow-y-auto p-1">
              {opcoes.map((n) => {
                const usa = quemUsaONcm(n);
                const marcado = escolhido?.ncm === n.ncm;
                return (
                  <label
                    key={n.ncm}
                    className={cn('flex cursor-pointer items-start gap-3 rounded-md border p-3', marcado ? 'border-primary bg-primary/10' : 'border-input bg-card')}
                  >
                    <input type="radio" name={`${id}-ncm`} className="mt-0.5 h-5 w-5 flex-none accent-primary" checked={marcado} onChange={() => aoEscolher(n)} />
                    <span className="min-w-0">
                      <b className="font-mono">{n.escrito}</b>
                      {n.descricao && <span className="block break-words">{n.descricao}</span>}
                      {usa && <span className={`block break-words ${texto2}`}>{usa}</span>}
                      {!n.descricao && !usa && (
                        <span className={`block ${texto2}`}>{achados.tabela ? 'Está na tabela oficial.' : 'O número que você digitou. Confirme com o contador.'}</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {achados.temMais && <p className={texto2}>Há mais códigos. Escreva mais letras ou números.</p>}
          {!achados.temDescricoes && (
            <p className={texto2}>A tabela está só com os números. O nome acha o que a casa já usa; para os outros, procure pelo número.</p>
          )}
          <p className={texto2}>
            {achados.tabela
              ? `Tabela oficial ${achados.tabela.versao}${achados.tabela.ate ? `, vale até ${dataBr(achados.tabela.ate)}` : ''}.`
              : 'Sem tabela oficial em vigor no Regem agora: ele não confere se o código existe.'}
          </p>
        </>
      )}
    </fieldset>
  );
}
