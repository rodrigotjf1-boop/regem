'use client';

import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { mesmoMotivo, NOME_DO_LUGAR, oQueSeFezDoMotivo, quandoFoi, type DecisaoDoMotivo, type MotivoQueSeRepete } from '@/lib/avaliacoes';
import { LinhaDoQuadro } from './quadros';

interface Props {
  m: MotivoQueSeRepete;
  voltarPara: string;
  aoAbrir: (id: string) => void;
  aoFechar: () => void;
  /** Gravou: o que o servidor diz que foi feito. */
  aoDecidir: (diz: string) => void;
  /** Mudou enquanto a pessoa lia. Nulo: o motivo não existe mais. */
  aoMudar: (agora: MotivoQueSeRepete | null, recado: string) => void;
}

/** O mesmo motivo em várias notas da semana: os pedidos, quanto cada um esperou para sair, o que pode ser, a ideia e o que se faz dela. */
export function GavetaDoMotivo({ m, voltarPara, aoAbrir, aoFechar, aoDecidir, aoMudar }: Props) {
  const envio = useEnvio();
  const esperaram = m.pedidos.some((p) => p.espera !== null);
  const decidir = (decisao: DecisaoDoMotivo) => {
    const corpo = { lojaId: m.lojaId, motivo: m.motivo, decisao };
    void envio.mandar(
      corpo,
      () => apiAvaliacoes.decidirMotivo(corpo),
      (r) => aoDecidir(r.diz),
      (e) => {
        const { motivos } = doErro<{ motivos: MotivoQueSeRepete[] }>(e);
        if (e.code !== 'MOTIVO_MUDOU' || !Array.isArray(motivos)) return false;
        aoMudar(motivos.find((x) => mesmoMotivo(x, m)) ?? null, handleApiError(e, 'Este motivo mudou enquanto você lia.'));
        return true;
      },
    );
  };
  return (
    <Gaveta
      titulo={m.nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        m.podeDecidir ? (
          <>
            <Button type="button" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => decidir('avisada')}>
              {m.avisar ? `Avisar ${m.avisar}` : 'Já falei com a cozinha'}
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => decidir('agora_nao')}>
              Agora não
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        )
      }
    >
      <div className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial data-motivo={m.estado}>
        <Faixa tom={m.estado === 'pede' ? 'aviso' : 'info'} titulo={m.titulo}>
          {m.texto}
        </Faixa>
        {m.decidido && <Faixa tom="ok">{oQueSeFezDoMotivo(m)}</Faixa>}
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
        <Secao titulo="Os pedidos">
          <ul className="divide-y divide-border">
            {m.pedidos.map((p) => (
              <LinhaDoQuadro
                key={p.id}
                titulo={p.pedido ? `${NOME_DO_LUGAR[p.lugar]}, pedido ${p.pedido}` : NOME_DO_LUGAR[p.lugar]}
                texto={[quandoFoi(p), p.espera === null ? (esperaram ? 'sem a hora de quando saiu' : '') : `esperou ${p.espera} ${p.espera === 1 ? 'minuto' : 'minutos'} para sair`].filter(Boolean).join(' · ')}
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-10 whitespace-normal"
                  aria-label={`Abrir a avaliação: ${p.pedido ? `pedido ${p.pedido}` : `${NOME_DO_LUGAR[p.lugar]}, ${quandoFoi(p)}`}`}
                  onClick={() => aoAbrir(p.id)}
                >
                  Abrir
                </Button>
              </LinhaDoQuadro>
            ))}
          </ul>
        </Secao>
        <Secao titulo="O que pode ser">
          <p className="break-words">{m.podeSer}</p>
        </Secao>
        <Secao titulo="A ideia">
          <p className="break-words">{m.ideia}</p>
        </Secao>
        {m.estado !== 'quieto' && (
          <Secao titulo="Como vamos saber">
            <p className="break-words">{m.comoSaber}</p>
          </Secao>
        )}
      </div>
    </Gaveta>
  );
}
