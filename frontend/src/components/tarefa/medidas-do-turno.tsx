'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { DialogoDaComida } from '@/components/cozinha/comida';
import { DialogoMedir } from '@/components/cozinha/dialogo-medir';
import { FaixaDaFila } from '@/components/cozinha/fila-guardada';
import { grauGuardado, quandoFoi, useFilaDaCozinha } from '@/components/cozinha/ganchos';
import { GavetaDoEquipamento } from '@/components/cozinha/gaveta-do-equipamento';
import { FaixaDaCozinha, type OndeSeMede } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { handleApiError } from '@/lib/api';
import { apiCozinha } from '@/lib/api-cozinha';
import {
  TOM_DA_SITUACAO,
  TOM_DO_QUE_ESFRIA,
  medirEquipamento,
  medirOQueEsfria,
  type AlvoDaMedida,
  type AlvoDeMedir,
  type Comida,
  type EsfriamentoNaTela,
  type Nomeado,
  type TurnoDaCozinha,
} from '@/lib/cozinha';
import { semResposta, type EstadoDaFila } from '@/lib/fila-do-aparelho';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// AS MEDIDAS DA COZINHA EM TAREFAS (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-3): só o que pede alguém agora, para quem
// está no turno anotar dali mesmo. Com a rotina desligada, nada aparece, e Tarefas fica como sempre foi.

const DE_NOVO_MS = 60_000;

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; t: TurnoDaCozinha; velha?: string };

export function MedidasDoTurno() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [vez, setVez] = useState(0);
  const fila = useFilaDaCozinha();
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(
    () =>
      void ler(
        () => apiCozinha.turno(),
        (t) => setEstado({ tipo: 'pronto', t }),
        (e) => {
          const msg = handleApiError(e, 'Não consegui ler as medidas da cozinha agora.');
          setEstado((antes) => (antes.tipo === 'pronto' && semResposta(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
        },
      ),
    [ler],
  );
  useEffect(() => carregar(), [carregar, vez, fila.subiram]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const t = estado.tipo === 'pronto' ? estado.t : null;
  const desligada = t?.ligada === false;
  if (!fila.itens.length && (estado.tipo === 'lendo' || (desligada && !(estado.tipo === 'pronto' && estado.velha)))) return null;
  return (
    <Card className="mb-5 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold">Medidas da cozinha</h2>
        <Link href="/docs?aba=cozinha" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Abrir a cozinha
        </Link>
      </div>
      <FaixaDaFila fila={fila} lojaId={t?.ligada && !t.escolhaALoja ? t.loja.id : undefined} />
      {estado.tipo === 'erro' && <Falhou msg={estado.msg} tentar={carregar} />}
      {estado.tipo === 'pronto' && estado.velha && <Falhou msg={`${estado.velha} A lista é a da leitura de antes.`} tentar={carregar} />}
      {t?.ligada && t.escolhaALoja && <p className="break-words text-sm">{`Para ver o que falta medir, escolha a loja no alto da tela: ${t.lojas.join(', ')}.`}</p>}
      {t?.ligada && !t.escolhaALoja && <DoTurno t={t} fila={fila} vez={vez + fila.subiram} aoMudar={() => setVez((n) => n + 1)} />}
    </Card>
  );
}

type Turno = Extract<TurnoDaCozinha, { escolhaALoja: false }>;

function DoTurno({ t, fila, vez, aoMudar }: { t: Turno; fila: EstadoDaFila; vez: number; aoMudar: () => void }) {
  const [medindo, setMedindo] = useState<AlvoDeMedir | null>(null);
  const [aberto, setAberto] = useState<Nomeado | null>(null);
  const [comida, setComida] = useState<{ x: EsfriamentoNaTela; comida: Comida } | null>(null);
  const onde: OndeSeMede = { loja: t.loja, eu: t.eu, deNovoMinutos: t.deNovoMinutos };
  const guardada = (alvo: AlvoDaMedida, id: string) => {
    const m = fila.itens.filter((x) => x.alvo === alvo && x.alvoId === id && !x.recusa).at(-1);
    return m ? `${grauGuardado(m)}, guardada neste aparelho, ${quandoFoi(m)}` : null;
  };
  return (
    <>
      {t.faixa && <FaixaDaCozinha faixa={t.faixa} />}
      {(t.equipamentos.length > 0 || t.esfriando.length > 0) && (
        <ul className="divide-y divide-border">
          {t.equipamentos.map((e) => (
            <Linha
              key={e.id}
              nome={e.nome}
              grau={e.grau}
              texto={`${e.detalhe}. ${e.temDeFicar}.`}
              guardada={guardada('aparelho', e.id)}
              selo={{ tom: TOM_DA_SITUACAO[e.situacao], texto: e.rotulo }}
              botoes={
                <>
                  <Button type="button" size="sm" aria-label={`Anotar a medida: ${e.nome}`} onClick={() => setMedindo(medirEquipamento(e))}>
                    Anotar
                  </Button>
                  <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${e.nome}`} onClick={() => setAberto({ id: e.id, nome: e.nome })}>
                    Abrir
                  </Button>
                </>
              }
            />
          ))}
          {t.esfriando.map((x) => {
            const daComida = x.comida;
            return (
              <Linha
                key={x.id}
                nome={x.situacao === 'esfriando' ? `${x.nome}, esfriando` : x.nome}
                grau={null}
                texto={`${x.texto} ${x.alvo}.`}
                guardada={guardada('esfriamento', x.id)}
                selo={{ tom: TOM_DO_QUE_ESFRIA[x.situacao], texto: x.resta }}
                botoes={
                  <>
                    {daComida && (
                      <Button type="button" size="sm" aria-label={`O que foi feito: ${x.nome}`} onClick={() => setComida({ x, comida: daComida })}>
                        O que foi feito?
                      </Button>
                    )}
                    {x.situacao !== 'chegou' && (
                      <Button type="button" size="sm" variant={daComida ? 'outline' : 'default'} aria-label={`Anotar a medida: ${x.nome}`} onClick={() => setMedindo(medirOQueEsfria(x))}>
                        Anotar
                      </Button>
                    )}
                  </>
                }
              />
            );
          })}
        </ul>
      )}
      {aberto && (
        <GavetaDoEquipamento
          key={`gaveta-${aberto.id}`}
          id={aberto.id}
          nome={aberto.nome}
          onde={onde}
          fila={fila}
          vez={vez}
          aoMedir={(e) => setMedindo(medirEquipamento(e))}
          aoMudar={aoMudar}
          aoFechar={() => setAberto(null)}
        />
      )}
      {comida && <DialogoDaComida x={comida.x} comida={comida.comida} aoFechar={() => setComida(null)} aoMudar={aoMudar} />}
      {medindo && (
        <DialogoMedir
          key={`medir-${medindo.id}`}
          alvo={medindo}
          onde={onde}
          aoFechar={() => setMedindo(null)}
          aoMudar={aoMudar}
          aoAnotar={(r) => {
            // Saiu da faixa: a gaveta diz o que conferir. Sem conexão ela não abriria, e o recado já disse a hora de medir de novo.
            if (r.fora && !r.guardada) setAberto({ id: r.alvo.id, nome: r.alvo.nome });
          }}
        />
      )}
    </>
  );
}

function Linha({ nome, grau, texto, guardada, selo, botoes }: { nome: string; grau: string | null; texto: string; guardada: string | null; selo: { tom: Tom; texto: string }; botoes: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-56">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <b className="min-w-0 break-words">{nome}</b>
          {grau && <b className="whitespace-nowrap font-mono">{grau}</b>}
          <Selo tom={selo.tom} quebrar>
            {selo.texto}
          </Selo>
        </span>
        <span className={`block break-words ${texto2}`}>{texto}</span>
        {guardada && <span className="block font-semibold">{guardada}</span>}
      </div>
      <div className="flex flex-wrap gap-2">{botoes}</div>
    </li>
  );
}
