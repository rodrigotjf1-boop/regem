'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Faixa } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiEntregadores, type EntregadorAberto } from '@/lib/api-entregadores';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { DialogoDaNfse } from './dialogo-da-nfse';
import { DialogoDoCadastro } from './dialogo-do-cadastro';
import { useVerNfse } from './pagamento-do-mei';
import { SecoesDoIntermitente } from './secoes-do-intermitente';
import { SecoesDoMei } from './secoes-do-mei';
import { NOME_DO_VINCULO } from './textos';

// A GAVETA DE UM ENTREGADOR (frente 5 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Entregadores"). O conteúdo muda com o vínculo: o MEI tem os seis cuidados, o substituto e a NFS-e; os outros, a moto, as saídas
// com o km e o caminho da conta do dia. Cada gravação relê tudo; enquanto a leitura de agora não chega, as ações esperam (V37,
// V64). O "Finalizar e pagar" é o da página: o mesmo aviso das comandas em aberto e a mesma gravação.

type Leitura = { tipo: 'carregando' } | { tipo: 'ok' } | { tipo: 'aviso'; texto: string } | { tipo: 'erro'; motivo: string };

export function GavetaDoEntregador({
  id,
  verFinanceiro,
  versao,
  pagando,
  aoPagar,
  aoFechar,
  aoMudar,
}: {
  id: string;
  verFinanceiro: boolean;
  /** Muda quando a página grava algo deste entregador (o pagamento): a gaveta se relê. */
  versao: number;
  /** A página está pagando este entregador agora. */
  pagando: boolean;
  aoPagar: () => void;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [e, setE] = useState<EntregadorAberto | null>(null);
  const [leitura, setLeitura] = useState<Leitura>({ tipo: 'carregando' });
  const [dialogo, setDialogo] = useState<'cadastro' | 'nfse' | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const nota = useVerNfse(id);

  const carregar = useCallback(() => {
    setLeitura({ tipo: 'carregando' });
    void ler(
      () => apiEntregadores.ver(id),
      (lido) => {
        setE(lido);
        setLeitura({ tipo: 'ok' });
      },
      (erro) => {
        const motivo = erro instanceof Error ? erro.message : '';
        if (erro instanceof ApiError && [403, 404].includes(erro.status)) {
          setE(null);
          setLeitura({ tipo: 'aviso', texto: motivo });
        } else setLeitura({ tipo: 'erro', motivo });
      },
    );
  }, [ler, id]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const mudou = useCallback(() => {
    setDialogo(null);
    carregar();
    aoMudar();
  }, [carregar, aoMudar]);

  const desligado = leitura.tipo !== 'ok' || pagando;
  const mei = e?.vinculo === 'mei';
  const p = mei ? (e?.nfse ?? null) : null;
  const paga = p?.situacao === 'nada_a_pagar' ? p.ultimaPaga : null;
  const dica = !e
    ? ''
    : p?.situacao === 'falta'
      ? 'Sem a NFS-e, o "Finalizar e pagar" fica travado.'
      : p?.situacao === 'anexada'
        ? 'Com a NFS-e anexada, o pagamento pode sair.'
        : paga
          ? 'Pago com a nota guardada.'
          : e.vinculo === 'intermitente'
            ? 'A conta do dia e o recibo ficam em Pessoas › Contratação › Contas do dia.'
            : '';

  return (
    <Gaveta
      titulo={e?.nome ?? 'Entregador'}
      aoFechar={aoFechar}
      voltarPara="entregadores-titulo"
      media
      rodape={
        e ? (
          <>
            {dica && <p className={`m-0 mr-auto min-w-0 flex-1 basis-48 self-center break-words text-sm ${texto2}`}>{dica}</p>}
            <Button type="button" variant="outline" disabled={desligado} onClick={() => setDialogo('cadastro')}>
              Editar o cadastro
            </Button>
            {paga?.id && paga.valorCentavos != null && (
              <Button type="button" variant="outline" disabled={nota.baixando} onClick={() => void nota.ver(paga.id as string, paga.numero)}>
                {nota.baixando ? 'Baixando…' : 'Ver a NFS-e'}
              </Button>
            )}
            {p?.situacao === 'falta' && (
              <Button type="button" variant="outline" disabled={desligado || !e.cnpjMascarado} onClick={() => setDialogo('nfse')}>
                Anexar a NFS-e
              </Button>
            )}
            {p && p.situacao !== 'nada_a_pagar' && (
              <Button type="button" disabled={desligado || p.situacao !== 'anexada'} onClick={aoPagar}>
                {pagando ? 'Pagando…' : 'Finalizar e pagar'}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <div className="space-y-5 text-sm" aria-busy={leitura.tipo === 'carregando'}>
        {leitura.tipo === 'carregando' && !e && <SkeletonList rows={6} />}
        {leitura.tipo === 'aviso' && (
          <Faixa tom="aviso" titulo="Este entregador não abre aqui">
            {leitura.texto}
          </Faixa>
        )}
        {leitura.tipo === 'erro' && (
          <div className="space-y-3">
            <Faixa tom="critico" titulo={e ? 'Não deu para reler: o que está na tela pode ter mudado.' : 'Não deu para ler este entregador.'} alerta>
              {leitura.motivo && <span className={`block ${texto2}`}>{leitura.motivo}</span>}
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        )}
        {e && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {mei ? (
                <span className="inline-flex items-center rounded-full bg-primary/20 px-2.5 py-0.5 text-xs font-bold">{NOME_DO_VINCULO.mei}</span>
              ) : (
                <Selo>{NOME_DO_VINCULO[e.vinculo] ?? e.vinculo}</Selo>
              )}
            </div>
            {mei ? <SecoesDoMei e={e} desligado={desligado} aoMudar={mudou} /> : <SecoesDoIntermitente e={e} desligado={desligado} aoMudar={mudou} />}
          </>
        )}
      </div>
      {e && dialogo === 'cadastro' && <DialogoDoCadastro e={e} verFinanceiro={verFinanceiro} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
      {e && p && dialogo === 'nfse' && <DialogoDaNfse e={e} p={p} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
    </Gaveta>
  );
}
