'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { semPartirValor } from '@/lib/gorjeta';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { instanteEscrito } from '@/lib/para-voce';
import { diaMes, emLista, emPoucasPalavras, lerPerfil, quantasVezes, saiLogo, separarAssuntos, temOQueApagar, type AssuntoConhecido, type LinhaDita, type PerfilNaTela } from '@/lib/perfil-do-mister';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { cn } from '@/lib/utils';
import { PerguntaDoPrimeiroDia } from './perfil-comeco';
import { DialogoApagarTudo, GavetaDoPerfil } from './perfil-dizer';
import { QuandoElePodeFalar } from './quando-pode-falar';

// MISTER › JEITO E MEMÓRIA › "O QUE ELE APRENDEU DE MIM" (PV2b; protótipo `mockups/regem-mister-para-voce.html`, CP-8). É de quem está
// logado e só dele: nem o presidente vê o do gerente. "Quando ele pode falar" fica no meio, como no desenho, e lê sozinho: o perfil que
// não veio não esconde o horário. Cada mudança devolve a tela inteira, porque uma linha mexe em mais de um bloco.

const titulo = 'font-display text-xl font-bold outline-none';
const quebra = 'h-auto min-h-11 whitespace-normal py-2 text-left';

export function OQueEleAprendeu() {
  const [p, setP] = useState<PerfilNaTela | null>(null);
  const [erro, setErro] = useState(false);
  const [lendo, setLendo] = useState(false);
  const [fazendo, setFazendo] = useState<string | null>(null);
  const [gaveta, setGaveta] = useState<{ linha: LinhaDita | null } | null>(null);
  const [apagando, setApagando] = useState(false);
  const leitura = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();

  const ler = useCallback(() => {
    setLendo(true);
    return leitura(
      async () => lerPerfil(await api.get('/mister/perfil')),
      (v) => {
        setP(v);
        setErro(false);
      },
      () => setErro(true),
      () => setLendo(false),
    );
  }, [leitura]);
  useEffect(() => {
    void ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);

  /** O que a gravação devolveu. Gravou e veio num formato estranho: relê, sem dizer que falhou. */
  const receber = (resposta: unknown) => {
    leitura.invalidar();
    setLendo(false);
    try {
      setP(lerPerfil(resposta));
      setErro(false);
    } catch {
      void ler();
    }
  };
  /** Uma ação de cada vez. O botão tocado some com a linha: o foco vai ao título do bloco. */
  const agir = async (oque: string, fazer: () => Promise<unknown>, dito: string | null, foco: string): Promise<boolean> => {
    if (fazendo) return false;
    setFazendo(oque);
    leitura.invalidar();
    setLendo(false);
    let resposta: unknown;
    try {
      resposta = await fazer();
    } catch (e) {
      toast.error(handleApiError(e));
      // A linha já não é a que estava na tela: mostra como ficou.
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) void ler();
      return false;
    } finally {
      setFazendo(null);
      irPara(foco, true);
    }
    receber(resposta);
    if (dito) toast.success(dito);
    return true;
  };
  const irAoHorario = () => {
    setGaveta(null);
    irPara('t-hora');
  };

  return (
    <div className="space-y-5">
      <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-perfil">
        <h2 id="t-perfil" tabIndex={-1} className={titulo}>
          O que ele aprendeu de mim
        </h2>
        <p className={`max-w-3xl text-sm ${texto2}`}>
          Só você vê esta parte. O que você disser vale na hora na conversa com o Mister e entra na escolha do que vira mensagem, que ainda está em teste. Os avisos continuam saindo
          pela regra de sempre.
        </p>
        {!p && erro ? (
          <div className="rounded-lg border border-border p-6 text-center text-sm" role="alert">
            <p className="font-display text-base font-bold">Não consegui ler o que o Mister aprendeu.</p>
            <p className={`mx-auto mt-1 max-w-xl ${texto2}`}>Ele continua seguindo o que você já disse. Nada foi apagado.</p>
            <Button type="button" variant="outline" className="mt-3" disabled={lendo} onClick={() => void ler()}>
              {lendo ? 'Lendo…' : 'Tentar de novo'}
            </Button>
          </div>
        ) : !p ? (
          <div aria-busy="true" aria-label="Lendo o que ele aprendeu de você">
            <SkeletonList rows={3} />
          </div>
        ) : (
          <>
            {erro && (
              <p className="rounded-md bg-warn/10 px-3 py-2 text-sm" role="status">
                Não consegui atualizar agora. O que você vê é da última leitura.
              </p>
            )}
            <EmPoucasPalavras p={p} />
          </>
        )}
      </Card>

      {p && (
        <>
          {p.comeco.pendente && (
            <PerguntaDoPrimeiroDia
              // Cada pergunta nasce com a escolha em branco.
              key={p.comeco.pendente}
              pergunta={p.comeco.pendente}
              feitas={p.comeco.feitas}
              assuntos={p.assuntos}
              ocupado={!!fazendo}
              aoIrAoHorario={irAoHorario}
              aoResponder={(resposta, dito) => void agir('comeco', () => api.post('/mister/perfil/comeco', { pergunta: p.comeco.pendente, resposta }), dito, 't-perfil')}
            />
          )}

          <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-disse">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div className="min-w-0 flex-1 basis-72">
                <h2 id="t-disse" tabIndex={-1} className={titulo}>
                  Você me disse <Conta n={p.disse.length} />
                </h2>
                <p className={`max-w-3xl text-sm ${texto2}`}>Vale até você mudar. De seis em seis meses, ele pergunta se continua assim.</p>
              </div>
              <Button type="button" disabled={!!fazendo} onClick={() => setGaveta({ linha: null })}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Dizer uma coisa
              </Button>
            </div>
            {p.disse.length === 0 ? (
              <Vazia>Você ainda não disse nada. Pode ser aqui, ou na conversa: &quot;marketing, só no domingo à noite&quot;.</Vazia>
            ) : (
              <ul className="divide-y divide-border">
                {p.disse.map((l) => (
                  <Linha key={l.id} assunto={l.assunto} texto={l.ordem} meta={`desde ${diaMes(l.desde)}`} nota={l.conferir ? 'Já faz seis meses. Continua assim?' : null}>
                    {l.conferir && (
                      <Button
                        type="button"
                        disabled={!!fazendo}
                        aria-label={`Continua assim: ${l.ordem}`}
                        onClick={() => void agir(l.id, () => api.post(`/mister/perfil/linhas/${l.id}/continua`, {}), 'Combinado. Continua assim.', 't-disse')}
                      >
                        Continua assim
                      </Button>
                    )}
                    <Button type="button" variant="outline" disabled={!!fazendo} aria-label={`Mudar: ${l.ordem}`} onClick={() => setGaveta({ linha: l })}>
                      Mudar
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="text-destructive"
                      disabled={!!fazendo}
                      aria-label={`Apagar: ${l.ordem}`}
                      onClick={() => void agir(l.id, () => api.del(`/mister/perfil/linhas/${l.id}`), 'Apagado. Vale agora.', 't-disse')}
                    >
                      Apagar
                    </Button>
                  </Linha>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-percebi">
            <div>
              <h2 id="t-percebi" tabIndex={-1} className={titulo}>
                Eu percebi <Conta n={p.percebi.length} />
              </h2>
              <p className={`max-w-3xl text-sm ${texto2}`}>O Mister notou pelas suas respostas e pode ter errado. Ele só usa depois do seu &quot;É isso&quot;, e o que você não responder sai em 90 dias.</p>
            </div>
            {p.percebi.length === 0 ? (
              <Vazia>{p.perceber.ligado ? 'Ainda estou conhecendo você. Com umas três respostas parecidas num assunto, começo a escrever aqui.' : 'Nada. Perceber o seu jeito está desligado nesta empresa.'}</Vazia>
            ) : (
              <ul className="divide-y divide-border">
                {p.percebi.map((l) => (
                  <Linha key={l.id} assunto={l.assunto} texto={l.ordem} meta={quantasVezes(l)} nota={saiLogo(l.saiEm)}>
                    <Button
                      type="button"
                      disabled={!!fazendo}
                      aria-label={`É isso: ${l.ordem}`}
                      onClick={() => void agir(l.id, () => api.post(`/mister/perfil/linhas/${l.id}/responder`, { sim: true }), 'Combinado. Passou para "Você me disse".', 't-percebi')}
                    >
                      É isso
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!!fazendo}
                      aria-label={`Não é: ${l.ordem}`}
                      onClick={() => void agir(l.id, () => api.post(`/mister/perfil/linhas/${l.id}/responder`, { sim: false }), 'Certo, não uso isso.', 't-percebi')}
                    >
                      Não é
                    </Button>
                  </Linha>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-assuntos">
            <div>
              <h2 id="t-assuntos" className={titulo}>
                Assunto por assunto
              </h2>
              <p className={`max-w-3xl text-sm ${texto2}`}>Ele pode conhecer bem o seu jeito em dinheiro e ainda pouco em marketing. São as suas respostas dos últimos 90 dias.</p>
            </div>
            {p.porAssunto ? (
              <PorAssunto lista={p.porAssunto} />
            ) : (
              <div className="text-sm" role="alert">
                <p>Não consegui contar as suas respostas agora.</p>
                <Button type="button" variant="outline" className="mt-2" disabled={lendo} onClick={() => void ler()}>
                  {lendo ? 'Lendo…' : 'Tentar de novo'}
                </Button>
              </div>
            )}
          </Card>
        </>
      )}

      {/* Quem escolhe o horário responde à primeira pergunta do começo: o perfil relê. */}
      <QuandoElePodeFalar aoMudar={() => void ler()} />

      {p && (
        <>
          <Card className="space-y-3 p-4 sm:p-5" role="region" aria-labelledby="t-mudou">
            <h2 id="t-mudou" tabIndex={-1} className={titulo}>
              O que mudou nos últimos 30 dias
            </h2>
            {p.mudou.length === 0 ? (
              <Vazia>Nada mudou.</Vazia>
            ) : (
              <ul className="divide-y divide-border">
                {p.mudou.map((m) => (
                  <Linha key={m.id} assunto={m.assunto} texto={m.texto} meta={`${instanteEscrito(m.em)} · ${m.como}`}>
                    {m.desfaz && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!!fazendo}
                        aria-label={`Desfazer: ${m.texto}`}
                        onClick={() => void agir(m.id, () => api.post(`/mister/perfil/mudancas/${m.id}/desfazer`, {}), 'Desfeito. Voltou a ser como antes.', 't-mudou')}
                      >
                        Desfazer
                      </Button>
                    )}
                  </Linha>
                ))}
              </ul>
            )}
          </Card>
          {temOQueApagar(p) && (
            <Button type="button" variant="outline" className={cn(quebra, 'text-destructive')} disabled={!!fazendo} onClick={() => setApagando(true)}>
              Apagar tudo o que ele aprendeu de mim
            </Button>
          )}
        </>
      )}

      {gaveta && p && (
        <GavetaDoPerfil
          perfil={p}
          linha={gaveta.linha}
          aoSalvar={(resposta) => {
            setGaveta(null);
            receber(resposta);
            toast.success('Salvo. Vale agora na conversa com o Mister.');
          }}
          aoFicarVelha={() => void ler()}
          aoIrAoHorario={irAoHorario}
          aoFechar={() => setGaveta(null)}
        />
      )}
      {apagando && (
        <DialogoApagarTudo
          ocupado={fazendo === 'tudo'}
          aoFechar={() => setApagando(false)}
          aoApagar={() =>
            void agir('tudo', () => api.del('/mister/perfil'), 'Apagado.', 't-perfil').then((foi) => {
              if (foi) setApagando(false);
            })
          }
        />
      )}
    </div>
  );
}

const Conta = ({ n }: { n: number }) => <span className={`font-mono text-base font-semibold ${texto2}`}>({n})</span>;
const Vazia = ({ children }: { children: React.ReactNode }) => <p className={`rounded-lg border border-dashed border-border p-4 text-sm ${texto2}`}>{children}</p>;

function EmPoucasPalavras({ p }: { p: PerfilNaTela }) {
  const r = emPoucasPalavras(p);
  return (
    <div className="rounded-lg border border-border bg-secondary/40 p-4">
      <h3 className="font-display text-sm font-bold">Em poucas palavras</h3>
      <p className="mt-1 max-w-3xl break-words text-base">{semPartirValor(r.texto)}</p>
      {r.notas.map((n) => (
        <p key={n} className={`mt-1 max-w-3xl text-sm ${texto2}`}>
          {n}
        </p>
      ))}
    </div>
  );
}

function Linha({ assunto, texto, meta, nota = null, children }: { assunto: string; texto: string; meta: string; nota?: string | null; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <Selo quebrar>{assunto}</Selo>
        <p className="mt-1 break-words">{semPartirValor(texto)}</p>
        <p className={`break-words text-sm ${texto2}`}>{meta}</p>
        {nota && <p className="text-sm font-semibold">{nota}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

function PorAssunto({ lista }: { lista: AssuntoConhecido[] }) {
  const { com, sem } = separarAssuntos(lista);
  return (
    <>
      {com.length > 0 && (
        <ul className="divide-y divide-border">
          {com.map((a) => (
            <li key={a.area} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
              <p className="min-w-0 flex-1 basis-48 break-words font-semibold">{a.area}</p>
              <div className="min-w-0 flex-[2] basis-64 space-y-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Selo tom={a.conhecido ? 'ok' : 'info'}>{a.conhecido ? 'Conhecido' : 'Conhecendo'}</Selo>
                  <span className="text-sm">{a.melhorHora ? `Melhor hora: ${a.melhorHora}` : 'Ainda sem hora certa'}</span>
                </div>
                <div className="h-1.5 max-w-xs overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  <span className={cn('block h-full', a.conhecido ? 'bg-ok' : 'bg-info')} style={{ width: `${a.progresso}%` }} />
                </div>
                <p className={`text-sm ${texto2}`}>{a.frase}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {sem.length > 0 && (
        <p className={`text-sm ${texto2}`}>
          {com.length > 0 ? 'Ainda sem nenhuma resposta sua: ' : 'Você ainda não respondeu a nada do Mister nestes assuntos: '}
          {emLista(sem)}.
        </p>
      )}
    </>
  );
}
