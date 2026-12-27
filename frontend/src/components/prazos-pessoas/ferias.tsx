'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { diaBr, plural, type FeriasNaTela, type GavetaDoPrazo, type MesesDeMovimento } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Faixa, Fontes, LinkDoRegem, ListaDeDatas, Quadro, TopoDeDentro } from './pecas';
import { CampoDoDia, diaCabe, OQueAcontece, QuadroDoEnvio } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// PRAZOS › FÉRIAS (DP-5): a pessoa escolhe quem, quando e como; o servidor diz se o dia serve, por que não serve, quais servem, quantos dias
// sairiam em dobro e quando o papel e o pagamento têm de sair. "Combinei" só depois da conversa: aí ela sai da Escala. Nenhuma conta de dia
// aqui: cada escolha é lida de novo, e o botão espera a resposta do que está nos campos.

interface Escolha { pessoa: string; comeca: string; dias: number | null }
type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; t: FeriasNaTela; de: Escolha; velha?: string };

/** O movimento de cada mês, com o número escrito ao lado da barra. Lido à parte: soma um ano de venda, e a escolha não espera por ele. */
function Meses({ pessoa }: { pessoa: string }) {
  const m = useLeitura<MesesDeMovimento>(() => apiPrazos.meses(pessoa), 0, 'Não consegui ler o movimento dos meses agora.');
  if (m.l.tipo === 'ok' && !m.l.v.mostrar) return null;
  return (
    <Quadro titulo="Os meses que cabem, pelo movimento">
      {m.l.tipo === 'lendo' ? (
        <SkeletonList rows={2} />
      ) : m.l.tipo === 'erro' ? (
        <Falhou msg={m.l.msg} tentar={m.carregar} />
      ) : m.l.v.semDado ? (
        <p className="break-words text-sm">{m.l.v.semDado}</p>
      ) : (
        <>
          <ul className="space-y-3 text-sm" data-meses>
            {m.l.v.meses.map((x) => (
              <li key={x.mes}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="break-words">
                    {x.nome}
                    {x.nota && <b>. {x.nota}</b>}
                  </span>
                  <b className="font-mono">{x.indice}</b>
                </div>
                <div className="mt-1 h-2.5 rounded-full bg-secondary" aria-hidden="true">
                  <div className={cn('h-full rounded-full', x.nota ? 'bg-ok' : 'bg-primary')} style={{ width: `${x.largura}%` }} />
                </div>
              </li>
            ))}
          </ul>
          <p className={`break-words text-xs ${texto2}`}>{m.l.v.sobre}</p>
        </>
      )}
    </Quadro>
  );
}

/** "Combinei com Bruno": as datas de novo, o que sai da Escala e quem mais está fora. */
function DialogoDeCombinar({
  t,
  aoFechar,
  aoCombinar,
  aoMudar,
}: {
  t: FeriasNaTela;
  aoFechar: () => void;
  aoCombinar: (linha: string, gaveta: GavetaDoPrazo | null) => void;
  /** A data não vale mais, ou as férias dela mudaram: a tela de agora, e nada foi gravado. */
  aoMudar: (agora: FeriasNaTela, frase: string) => void;
}) {
  const envio = useEnvio();
  const d = t.dialogo;
  if (!d || !t.comeca || !t.dias) return null;
  const { comeca, dias } = t;
  const enviar = () =>
    void envio.mandar(
      { pessoa: t.pessoa.id, comeca, dias, versao: t.versao },
      (pedido) => apiPrazos.combinar(t.pessoa.id, { comeca, dias, versao: t.versao, pedido }),
      (r) => {
        toast.success(r.frase, 8000);
        aoCombinar(r.linha, r.gaveta);
      },
      (e) => {
        const agora = doErro<{ ferias: FeriasNaTela }>(e).ferias;
        if (!agora) return false;
        aoMudar(agora, handleApiError(e, 'Esta data não vale mais. Confira de novo.'));
        return true;
      },
    );
  return (
    <QuadroDoEnvio titulo={d.titulo} confirmar={d.confirmar} pronto voltarPara="ferias-como-fica" envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <OQueAcontece d={d} foco />
    </QuadroDoEnvio>
  );
}

export function Ferias({ pessoa, aoVoltar, aoCombinar }: { pessoa: string; aoVoltar: () => void; aoCombinar: (linha: string, gaveta: GavetaDoPrazo | null) => void }) {
  const [quer, setQuer] = useState<Escolha>({ pessoa, comeca: '', dias: null });
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [lendo, setLendo] = useState(true);
  const [combinando, setCombinando] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const buscar = useCallback(
    (e: Escolha) => {
      setLendo(true);
      void ler(
        () => apiPrazos.ferias(e.pessoa, { ...(e.comeca ? { comeca: e.comeca } : {}), ...(e.dias ? { dias: e.dias } : {}) }),
        (t) => setEstado({ tipo: 'pronto', t, de: e }),
        (erro) => {
          const msg = handleApiError(erro, 'Não consegui ler as férias agora.');
          setEstado((antes) => (antes.tipo === 'pronto' && antes.de.pessoa === e.pessoa && !(erro instanceof ApiError && erro.status === 404) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
        },
        () => setLendo(false),
      );
    },
    [ler],
  );
  useEffect(() => {
    buscar({ pessoa, comeca: '', dias: null });
    return () => {
      clearTimeout(espera.current);
      ler.invalidar();
    };
  }, [buscar, ler, pessoa]);

  const t = estado.tipo === 'pronto' ? estado.t : null;
  /** Lê já (um toque) ou depois de a pessoa parar de digitar o dia; o dia pela metade ou fora dos limites não é lido. */
  const mudar = (campos: Partial<Escolha>, jaLe: boolean) => {
    const novo = { ...quer, ...campos };
    setQuer(novo);
    clearTimeout(espera.current);
    ler.invalidar();
    if (novo.comeca && t?.campo && novo.pessoa === t.pessoa.id && !diaCabe(t.campo, novo.comeca)) {
      setLendo(false);
      return;
    }
    setLendo(true);
    if (jaLe) buscar(novo);
    else espera.current = setTimeout(() => buscar(novo), 400);
  };
  /** O que está nos campos é o que a tela de baixo descreve? */
  const emDia = !lendo && !!t && t.pessoa.id === quer.pessoa && (t.comeca ?? '') === quer.comeca && (quer.dias === null || t.dias === quer.dias);

  return (
    <div className="space-y-4">
      <TopoDeDentro caminho="Prazos › Férias" voltar="Voltar aos prazos" aoVoltar={aoVoltar}>
        Você escolhe o dia; o Regem diz se pode, por que não pode, e quando o papel e o pagamento têm de sair. A pessoa só sai da Escala depois de você combinar com ela.
      </TopoDeDentro>
      {estado.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando as férias…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
      {estado.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={estado.msg} tentar={() => buscar(quer)} />
        </Card>
      )}
      {estado.tipo === 'pronto' && t && (
        <>
          {estado.velha && (
            <Card className="p-3">
              <Falhou msg={`${estado.velha} A tela é a da leitura de antes.`} tentar={() => buscar(quer)} />
            </Card>
          )}
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <Quadro titulo="Escolher a data">
              <div className="space-y-1">
                <Label htmlFor="ferias-quem">Quem</Label>
                <Select id="ferias-quem" value={quer.pessoa} onChange={(e) => mudar({ pessoa: e.target.value, comeca: '', dias: null }, true)}>
                  {t.quem.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nome}
                    </option>
                  ))}
                </Select>
                <p className={`break-words text-xs ${texto2}`}>{t.pessoa.meta}</p>
              </div>
              {t.periodo && (
                <p className="break-words text-sm">
                  Do período de {diaBr(t.periodo.inicio)} a {diaBr(t.periodo.fim)}. As férias têm de terminar até <b>{diaBr(t.periodo.limite)}</b>.
                  {t.periodo.partes.map((x) => (
                    <span key={x.de} className="block">
                      Já tem {plural(x.dias, 'dia', 'dias')}: de {diaBr(x.de)} a {diaBr(x.ate)}.
                    </span>
                  ))}
                </p>
              )}
              {t.campo && (
                <>
                  <CampoDoDia id="ferias-dia" campo={{ rotulo: 'Começam em', ...t.campo }} valor={quer.comeca} aoMudar={(comeca) => mudar({ comeca }, false)} />
                  <div className="space-y-1">
                    <Label htmlFor="ferias-como">Como</Label>
                    <Select id="ferias-como" value={String(quer.dias ?? t.dias ?? '')} onChange={(e) => mudar({ dias: Number(e.target.value) }, true)}>
                      {t.jeitos.map((j) => (
                        <option key={j.dias} value={j.dias}>
                          {j.nome}
                        </option>
                      ))}
                    </Select>
                    {t.sobreDividir && <p className={`break-words text-xs ${texto2}`}>{t.sobreDividir}</p>}
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-sm font-bold">Dias que servem</h4>
                    {t.servem.length > 0 && (
                      <div className="flex flex-wrap gap-2" role="group" aria-label="Dias em que as férias podem começar">
                        {t.servem.map((s) => (
                          <Button
                            key={s.dia}
                            type="button"
                            size="sm"
                            variant={quer.comeca === s.dia ? 'default' : 'outline'}
                            aria-pressed={quer.comeca === s.dia}
                            className="min-h-10"
                            onClick={() => mudar({ comeca: s.dia }, true)}
                          >
                            {s.nome}
                          </Button>
                        ))}
                      </div>
                    )}
                    {t.sobreOsDias && <p className={`break-words text-xs ${texto2}`}>{t.sobreOsDias}</p>}
                  </div>
                </>
              )}
            </Quadro>
            <div className="min-w-0 space-y-4">
              <Quadro titulo="Como fica" className={cn(!emDia && 'opacity-70')}>
                <div id="ferias-como-fica" tabIndex={-1} className="space-y-3 focus:outline-none" aria-busy={lendo} role="status">
                  {t.semEscolha && (
                    <Faixa tom="info" titulo={t.semEscolha.titulo}>
                      {t.semEscolha.texto} {t.semEscolha.onde && <LinkDoRegem onde={t.semEscolha.onde} />}
                    </Faixa>
                  )}
                  {t.resultado && (
                    <Faixa tom={t.resultado.tom} titulo={t.resultado.titulo}>
                      {t.resultado.texto}
                    </Faixa>
                  )}
                  {t.aviso && <Faixa tom="warn">{t.aviso}</Faixa>}
                </div>
                {t.datas.length > 0 && <ListaDeDatas datas={t.datas} />}
                {t.dialogo && (
                  <Button type="button" className={BOTAO_DO_PE} disabled={!emDia} onClick={() => setCombinando(true)}>
                    {t.dialogo.confirmar}
                  </Button>
                )}
              </Quadro>
              {!t.semEscolha && <Meses key={t.pessoa.id} pessoa={t.pessoa.id} />}
            </div>
          </div>
          <Card className="p-4">
            <Fontes fontes={t.fontes} />
          </Card>
          {combinando && (
            <DialogoDeCombinar
              t={t}
              aoFechar={() => setCombinando(false)}
              aoCombinar={aoCombinar}
              aoMudar={(agora, frase) => {
                setCombinando(false);
                ler.invalidar();
                setLendo(false);
                const de = { pessoa: agora.pessoa.id, comeca: agora.comeca ?? '', dias: agora.dias };
                setQuer(de);
                setEstado({ tipo: 'pronto', t: agora, de });
                toast.error(frase, 9000);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
