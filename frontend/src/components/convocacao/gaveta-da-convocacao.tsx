'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiConvocacao, reais, type ConvocacaoVista, type MotivoDoDesmarcar } from '@/lib/api-convocacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { DialogoDesmarcar } from './dialogo-desmarcar';
import { DialogoMotivo } from './dialogo-motivo';
import { Dado, Faixa, ListaDeConferencias, Secao } from './pecas';
import { horarioDoTurno, tomDaSituacao } from './situacao';

// A CONVOCAÇÃO ABERTA ("Ver", em Pessoas › Contratação › Convocações; frente 3 da contratação, fase 7; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação", seções 4 e 5): o turno, quem convocou, o prazo, o que o
// Regem conferiu ao mandar, o desmarcar (quando houve) e o histórico na ordem do tempo — "o que o Regem guarda" (A:189–195).
// No turno aceito que ainda não começou, "Desmarcar"; na convocação da sequência sem o motivo, "Registrar o motivo".

const MOTIVO_ROTULO: Record<MotivoDoDesmarcar, string> = {
  loja_fecha: 'A loja vai fechar no dia',
  evento_cancelado: 'O evento do dia foi cancelado',
  movimento_menor: 'Movimento menor que o previsto',
  outro: 'Outro',
};

type Estado = { tipo: 'carregando' } | { tipo: 'pronto'; c: ConvocacaoVista } | { tipo: 'aviso'; texto: string } | { tipo: 'erro'; motivo: string };

export function GavetaDaConvocacao({
  id,
  aoFechar,
  aoMudar,
  aoVerConta,
}: {
  id: string;
  aoFechar: () => void;
  aoMudar: () => void;
  /** Abre a conta do dia desta convocação (fase 8). */
  aoVerConta: (convocacaoId: string) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [desmarcando, setDesmarcando] = useState(false);
  const [motivo, setMotivo] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    ler(
      () => apiConvocacao.ver(id),
      (c) => setEstado({ tipo: 'pronto', c }),
      (e) => {
        if (e instanceof ApiError && [403, 404].includes(e.status)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler, id]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const mudou = () => {
    carregar();
    aoMudar();
  };
  const c = estado.tipo === 'pronto' ? estado.c : null;

  return (
    <Gaveta
      titulo={c ? c.titulo : 'Convocação'}
      aoFechar={aoFechar}
      voltarPara="convocacoes-titulo"
      rodape={
        c && (c.podeDesmarcar || c.pedeMotivo || c.verConta) ? (
          <>
            {c.verConta && (
              <Button type="button" variant="outline" onClick={() => aoVerConta(c.id)}>
                Ver a conta do dia
              </Button>
            )}
            {c.pedeMotivo && (
              <Button type="button" variant="outline" onClick={() => setMotivo(true)}>
                Registrar o motivo
              </Button>
            )}
            {c.podeDesmarcar && c.desmarcar && (
              <Button type="button" variant="destructive" onClick={() => setDesmarcando(true)}>
                Desmarcar
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <div className="space-y-5 text-sm">
        {estado.tipo === 'carregando' && <SkeletonList rows={5} />}
        {estado.tipo === 'aviso' && <Faixa tom="aviso" titulo="Esta convocação não abre aqui">{estado.texto}</Faixa>}
        {estado.tipo === 'erro' && (
          <div className="space-y-3">
            <Faixa tom="critico" titulo="Não deu para ler a convocação." alerta>
              {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        )}
        {c && (
          <>
            <div className="flex flex-wrap gap-1.5">
              <Selo tom={tomDaSituacao(c.situacao)} quebrar>
                {c.rotulo}
              </Selo>
              {c.pedeMotivo && <Selo tom="aviso">Falta o motivo da repetição</Selo>}
            </div>
            {c.motivoDoEnvio && <Faixa tom="aviso" titulo="A convocação não saiu pelo WhatsApp da loja">{c.motivoDoEnvio}</Faixa>}
            <Secao id="convocacao-turno" titulo="O turno">
              <dl className="m-0 space-y-1.5">
                <Dado rotulo="Pessoa">{c.nome}</Dado>
                <Dado rotulo="Função">{c.funcao ?? '—'}</Dado>
                <Dado rotulo="Horário">{horarioDoTurno(c)}</Dado>
                <Dado rotulo="Convocada por">{c.convocadaPorNome ?? '—'}</Dado>
                {c.motivoRepeticao && <Dado rotulo="Motivo da repetição">{c.motivoRepeticao}</Dado>}
                {c.situacao === 'desmarcada' && (
                  <Dado rotulo="Desmarcada">
                    {c.desmarcarMotivo ? MOTIVO_ROTULO[c.desmarcarMotivo] : '—'}
                    {c.desmarcarTexto ? ` — ${c.desmarcarTexto}` : ''}
                    {c.justoMotivo ? ' · com justo motivo, sem multa' : c.multaCentavos ? ` · multa de ${reais(c.multaCentavos)}` : ''}
                  </Dado>
                )}
              </dl>
            </Secao>
            {c.historico.length > 0 && (
              <Secao id="convocacao-historico" titulo="O que o Regem guarda">
                <ol className="m-0 list-none space-y-1.5 p-0">
                  {c.historico.map((h, i) => (
                    <li key={`${h.tipo}-${h.em}-${i}`} className="grid min-w-0 grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-2">
                      <span className={`font-mono text-xs ${texto2}`}>
                        {h.dia}
                        {h.hora ? ` ${h.hora}` : ''}
                      </span>
                      <span className="min-w-0 break-words">{h.texto}</span>
                    </li>
                  ))}
                </ol>
              </Secao>
            )}
            {c.conferencias.length > 0 && (
              <Secao id="convocacao-conferencias" titulo="O que o Regem conferiu ao mandar">
                <ListaDeConferencias linhas={c.conferencias} />
              </Secao>
            )}
          </>
        )}
      </div>
      {c && desmarcando && c.desmarcar && (
        <DialogoDesmarcar
          convocacao={c}
          aoFechar={() => {
            setDesmarcando(false);
            mudou();
          }}
          aoDesmarcada={() => aoMudar()}
          aoVerConta={aoVerConta}
        />
      )}
      {c && motivo && (
        <DialogoMotivo
          convocacaoId={c.id}
          titulo={c.titulo}
          aoFechar={() => setMotivo(false)}
          aoGravado={() => {
            setMotivo(false);
            mudou();
          }}
        />
      )}
    </Gaveta>
  );
}
