'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados, type Papel } from '@/lib/api-dados-da-loja';
import {
  acoesDoPeDoCaso, type AcaoDoCaso, type AnexoDoCaso, type CasoDoPresidente, type CasoNaTela, type EnvioDoCaso, type OQueTinha, type PassoNaTela,
} from '@/lib/casos-da-loja';
import { TOM } from '@/lib/dados-da-loja';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { BOTAO_DO_PE, Faixa, Historico } from '@/components/financeiro/contas/pecas';
import {
  DialogoAoAdvogado, DialogoDaDms, DialogoDasPerguntas, DialogoDosRascunhos, DialogoJaAvisei, DialogoJaCompletei, DialogoJaDisse, DialogoNaoAvisar,
} from './dialogos-da-decisao';
import { DialogoDasFotos, DialogoDesligar, DialogoDesmarcar, DialogoDoPasso, DialogoDoPinDeQuemUsava, DialogoPerdiOCelular } from './dialogos-dos-passos';
import { FaixaDe, Linhas, ParesDe, Quadrinho, type DoDialogo } from './pecas';
import { CorrigirOCaso } from './sumiu-ou-vazou';

// UM CASO DE VAZAMENTO (protótipo `mockups/regem-dados-da-loja.html`, "Vazou"; CD-11 e CD-12): os passos, os prazos, o que estava nele, as perguntas da
// lei e a decisão. As frases e as ações saem prontas do servidor, e a resposta da gerência já vem só com os passos (CD-13): a tela mostra o que chegou.

/** O prazo e as contas mudam com a hora: com a tela aberta, o caso se lê de novo. Com um diálogo aberto, não: vale o que a pessoa está vendo (V141). */
const DE_NOVO_MS = 60_000;

type Estado = { tipo: 'carregando' } | { tipo: 'erro' | 'fora'; msg: string } | { tipo: 'pronto'; c: CasoNaTela; velha: string | null };
type DaDecisao = Exclude<AcaoDoCaso, 'registro'>;
type Aberto = { qual: 'passo' | 'desmarcar'; passo: PassoNaTela } | { qual: 'fotos' } | { qual: DaDecisao };

const ROTULO: Record<AcaoDoCaso, string> = {
  advogado: 'Mandar ao advogado', rascunhos: 'Ver os rascunhos', avisei: 'Já avisei', nao_avisar: 'Não vou avisar', responder: 'Responder as perguntas',
  declarei: 'Já disse à ANPD', completei: 'Já completei', registro: 'Baixar o registro', corrigir: 'Corrigir o caso', dms: 'Avisar a DMS',
};
const ANEXO: Record<AnexoDoCaso['tipo'], { titulo: string; nome: string }> = {
  boletim: { titulo: 'O boletim', nome: 'boletim-caso' },
  aviso: { titulo: 'A prova do aviso', nome: 'prova-do-aviso-caso' },
  declaracao: { titulo: 'O comprovante da ANPD', nome: 'comprovante-anpd-caso' },
};
const SAIU: Record<EnvioDoCaso['situacao'], { tom: 'ok' | 'aviso' | 'critico' | 'neutro' | 'info'; rotulo: string }> = {
  mandando: { tom: 'info', rotulo: 'Saindo' },
  mandado: { tom: 'ok', rotulo: 'Saiu' },
  nao_saiu: { tom: 'critico', rotulo: 'Não saiu' },
  nao_sei: { tom: 'aviso', rotulo: 'Não sei se saiu' },
  aberto: { tom: 'neutro', rotulo: 'Conversa aberta' },
};
const DAS_FOTOS = 'Tinha foto de cliente nele?';

/** `aoMudar`: algo mudou neste caso, e a lista ao lado precisa ler de novo. */
export function OCaso({ id, aoMudar }: { id: string; aoMudar: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiDados.caso(id),
      (c) => setEstado({ tipo: 'pronto', c, velha: null }),
      (e) => {
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Caso não encontrado.') });
        const msg = handleApiError(e, 'Não consegui abrir este caso agora.');
        setEstado((antes) => (antes.tipo === 'pronto' ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  const parado = !!aberto || ocupado;
  useEffect(() => (parado ? undefined : lerComAbaVisivel(carregar, DE_NOVO_MS)), [carregar, parado]);

  // Feito o passo, o botão que a pessoa tocou some da lista. Se o foco se perdeu com ele, volta ao nome do caso.
  const titulo = useRef<HTMLHeadingElement>(null);
  const agiu = useRef(false);
  useEffect(() => {
    if (estado.tipo !== 'pronto' || !agiu.current) return;
    agiu.current = false;
    if (!document.activeElement || document.activeElement === document.body) titulo.current?.focus();
  }, [estado]);
  const mudou = () => {
    agiu.current = true;
    carregar();
    aoMudar();
  };

  const baixar = async (qual: () => Promise<Papel>, semResposta: string) => {
    if (ocupado) return;
    setOcupado(true);
    try {
      const { blob, nome } = await qual();
      baixarAnexo(blob, nome);
    } catch (e) {
      toast.error(handleApiError(e, semResposta), 8000);
    } finally {
      setOcupado(false);
    }
  };

  if (estado.tipo === 'carregando')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Abrindo o caso…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (estado.tipo !== 'pronto')
    return (
      <Faixa tom={estado.tipo === 'fora' ? 'aviso' : 'critico'} aoVivo>
        <p>{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </Faixa>
    );

  const { c, velha } = estado;
  const agir = (a: AcaoDoCaso) =>
    a === 'registro' ? void baixar(() => apiDados.baixarRegistro(c.id, c.numero), 'Não consegui baixar o registro agora. Tente de novo.') : setAberto({ qual: a });
  const passos = <OsPassos passos={c.passos} aoAbrir={setAberto} />;
  return (
    <section className="space-y-5" aria-labelledby="caso-titulo">
      <div className="min-w-0">
        <h2 ref={titulo} id="caso-titulo" tabIndex={-1} className="break-words font-display text-lg font-bold focus:outline-none">
          {c.titulo}
        </h2>
        <p className={`break-words text-sm ${texto2}`}>{c.cabeca}</p>
      </div>
      {velha && (
        <Faixa tom="aviso" aoVivo>
          <p>{velha} O que você vê é da leitura de antes, e os prazos seguem contando.</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
            Tentar de novo
          </Button>
        </Faixa>
      )}
      <FaixaDe faixa={c.faixa} />
      {c.papel === 'presidente' ? (
        <DoPresidente c={c} ocupado={ocupado} passos={passos} aoAbrir={setAberto} aoAgir={agir} />
      ) : (
        <>
          {passos}
          {c.fotos && (
            <Linhas itens={[{ chave: 'fotos', titulo: DAS_FOTOS, texto: 'Pergunte a quem usava', lado: <DasFotos tem={c.fotos.tem} aoAbrir={() => setAberto({ qual: 'fotos' })} /> }]} />
          )}
        </>
      )}
      {c.anexos.length > 0 && (
        <Quadrinho id="caso-arquivos" titulo="Os arquivos" vazio={null}>
          <Linhas
            itens={c.anexos.map((a) => ({
              chave: a.id,
              titulo: ANEXO[a.tipo].titulo,
              texto: a.quando,
              lado: (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={ocupado}
                  aria-label={`Baixar: ${ANEXO[a.tipo].titulo}, ${a.quando}`}
                  onClick={() => void baixar(() => apiDados.baixarAnexoDoCaso(c.id, a.id, `${ANEXO[a.tipo].nome}-${c.numero}`), 'Não consegui baixar o arquivo agora. Tente de novo.')}
                >
                  Baixar
                </Button>
              ),
            }))}
          />
        </Quadrinho>
      )}
      {c.papel === 'presidente' && <OQueJaFoi c={c} />}
      {aberto && <DialogoDoCaso aberto={aberto} c={c} aoFechar={() => setAberto(null)} aoMudar={mudou} />}
    </section>
  );
}

function OsPassos({ passos, aoAbrir }: { passos: readonly PassoNaTela[]; aoAbrir: (a: Aberto) => void }) {
  return (
    <Quadrinho id="caso-passos" titulo="Os passos" vazio={null}>
      <Linhas
        itens={passos.map((p) => ({
          chave: p.id,
          titulo: p.titulo,
          texto: p.texto,
          lado: (
            <span className="flex flex-wrap items-center gap-2">
              {p.marca && <Selo tom={TOM[p.tom]}>{p.marca}</Selo>}
              {p.botao && (
                <Button type="button" size="sm" variant={p.primeiro ? 'default' : 'outline'} aria-label={`${p.botao}: ${p.titulo}`} onClick={() => aoAbrir({ qual: 'passo', passo: p })}>
                  {p.botao}
                </Button>
              )}
              {p.desfaz && (
                <Button type="button" size="sm" variant="ghost" aria-label={`Desmarcar: ${p.titulo}`} onClick={() => aoAbrir({ qual: 'desmarcar', passo: p })}>
                  Desmarcar
                </Button>
              )}
            </span>
          ),
        }))}
      />
    </Quadrinho>
  );
}

function DasFotos({ tem, aoAbrir }: { tem: boolean | null; aoAbrir: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Selo tom={tem === null ? 'aviso' : tem ? 'critico' : 'ok'}>{tem === null ? 'Falta dizer' : tem ? 'Tinha' : 'Não tinha'}</Selo>
      <Button type="button" size="sm" variant="outline" aria-label={`${tem === null ? 'Dizer' : 'Mudar'}: ${DAS_FOTOS}`} onClick={aoAbrir}>
        {tem === null ? 'Dizer' : 'Mudar'}
      </Button>
    </span>
  );
}

/** A decisão do presidente: os prazos, o que estava nele, as perguntas da lei e o que ele já decidiu. */
function DoPresidente({
  c,
  ocupado,
  passos,
  aoAbrir,
  aoAgir,
}: {
  c: CasoDoPresidente;
  ocupado: boolean;
  passos: React.ReactNode;
  aoAbrir: (a: Aberto) => void;
  aoAgir: (a: AcaoDoCaso) => void;
}) {
  const doPe = acoesDoPeDoCaso(c.acoes);
  // A pergunta das fotos se responde ali mesmo, e dá para mudar depois. O resto se acerta em "Corrigir o caso".
  const botaoDe = (x: OQueTinha): { rotulo: string; qual: 'fotos' | 'corrigir' } | null =>
    x.id === 'fotos' ? { rotulo: x.botao ? 'Dizer' : 'Mudar', qual: 'fotos' } : x.botao ? { rotulo: 'Dizer', qual: x.botao } : null;
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-5">
          {passos}
          <Quadrinho id="caso-prazos" titulo="Os prazos" vazio={null}>
            <Linhas
              itens={c.prazos.map((p) => ({
                chave: p.id,
                titulo: p.titulo,
                texto: p.texto,
                lado: (
                  <span className="flex flex-wrap items-center gap-2">
                    <Selo tom={TOM[p.tom]}>{p.marca}</Selo>
                    {p.botao && (
                      <Button type="button" size="sm" variant="outline" aria-label={ROTULO.dms} onClick={() => aoAbrir({ qual: 'dms' })}>
                        Avisar
                      </Button>
                    )}
                  </span>
                ),
              }))}
            />
            {c.dica && <p className={`break-words text-xs ${texto2}`}>{c.dica}</p>}
          </Quadrinho>
        </div>
        <div className="min-w-0 space-y-5">
          <Quadrinho id="caso-tinha" titulo={c.tinha.titulo} vazio={c.tinha.itens.length ? null : 'O Regem não tem nenhuma conversa guardada. Confira no próprio WhatsApp.'}>
            <Linhas
              itens={c.tinha.itens.map((x) => {
                const b = botaoDe(x);
                return {
                  chave: x.id,
                  titulo: x.titulo,
                  texto: x.texto,
                  lado: (
                    <span className="flex flex-wrap items-center gap-2">
                      <Selo tom={TOM[x.tom]}>{x.marca}</Selo>
                      {b && (
                        <Button type="button" size="sm" variant="outline" aria-label={`${b.rotulo}: ${x.titulo}`} onClick={() => aoAbrir({ qual: b.qual })}>
                          {b.rotulo}
                        </Button>
                      )}
                    </span>
                  ),
                };
              })}
            />
          </Quadrinho>
          {c.acoes.includes('responder') && (
            <Quadrinho id="caso-perguntas" titulo="Precisa avisar?" vazio={null}>
              <Linhas
                itens={c.perguntas.map((p) => ({
                  chave: p.id,
                  titulo: p.titulo,
                  texto: p.resposta ? `${p.texto}. A sua resposta: ${p.resposta === 'sim' ? 'sim' : 'não'}` : p.texto,
                  lado: <Selo tom={TOM[p.tom]}>{p.marca}</Selo>,
                }))}
              />
              <p className={`break-words text-xs ${texto2}`}>{c.dicaDasPerguntas}</p>
              <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir({ qual: 'responder' })}>
                {ROTULO.responder}
              </Button>
            </Quadrinho>
          )}
          {c.decisao.length > 0 && (
            <Quadrinho id="caso-decisao" titulo="A decisão" vazio={null}>
              <div className="rounded-lg border border-border bg-card p-3">
                <ParesDe linhas={c.decisao} />
              </div>
            </Quadrinho>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="O que fazer neste caso">
        {doPe.map((a, i) => (
          <Button key={a} type="button" variant={i ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={ocupado} onClick={() => aoAgir(a)}>
            {ROTULO[a]}
          </Button>
        ))}
      </div>
    </>
  );
}

/** O que saiu da loja por aqui, e o que aconteceu. Nada disto se apaga: correção é linha nova. */
function OQueJaFoi({ c }: { c: CasoDoPresidente }) {
  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
      <Quadrinho id="caso-aconteceu" titulo="O que aconteceu" vazio={null}>
        <Historico itens={c.aconteceu.map((e) => ({ texto: e.texto, quem: null, quando: e.quando }))} />
      </Quadrinho>
      {c.envios.length > 0 && (
        <Quadrinho id="caso-envios" titulo="O que saiu por aqui" vazio={null}>
          <Linhas
            itens={c.envios.map((e) => ({
              chave: e.id,
              titulo: e.para === 'dms' ? 'Para a DMS' : 'Para o advogado',
              texto: `${e.porOnde === 'email' ? 'Por e-mail' : 'Pelo WhatsApp'}, ${e.quando}`,
              lado: <Selo tom={SAIU[e.situacao].tom}>{SAIU[e.situacao].rotulo}</Selo>,
            }))}
          />
        </Quadrinho>
      )}
    </div>
  );
}

function DialogoDoCaso({ aberto, c, ...d }: DoDialogo & { aberto: Aberto; c: CasoNaTela }) {
  const alvo = { id: c.id, numero: c.numero, versao: c.versao };
  if (aberto.qual === 'desmarcar') return <DialogoDesmarcar alvo={alvo} passo={aberto.passo} {...d} />;
  if (aberto.qual === 'fotos') return <DialogoDasFotos alvo={alvo} caso={c} {...d} />;
  if (aberto.qual === 'passo') {
    if (aberto.passo.id === 'sessoes') return <DialogoPerdiOCelular alvo={alvo} caso={c} {...d} />;
    if (aberto.passo.id === 'aparelho') return <DialogoDesligar alvo={alvo} caso={c} {...d} />;
    if (aberto.passo.id === 'pins') return <DialogoDoPinDeQuemUsava alvo={alvo} caso={c} {...d} />;
    return <DialogoDoPasso alvo={alvo} caso={c} passo={aberto.passo} {...d} />;
  }
  if (c.papel !== 'presidente') return null;
  switch (aberto.qual) {
    case 'advogado':
      return <DialogoAoAdvogado alvo={alvo} caso={c} {...d} />;
    case 'rascunhos':
      return <DialogoDosRascunhos caso={c} aoFechar={d.aoFechar} />;
    case 'avisei':
      return <DialogoJaAvisei alvo={alvo} caso={c} {...d} />;
    case 'nao_avisar':
      return <DialogoNaoAvisar alvo={alvo} {...d} />;
    case 'responder':
      return <DialogoDasPerguntas alvo={alvo} caso={c} {...d} />;
    case 'declarei':
      return <DialogoJaDisse alvo={alvo} caso={c} {...d} />;
    case 'completei':
      return <DialogoJaCompletei alvo={alvo} caso={c} {...d} />;
    case 'corrigir':
      return <CorrigirOCaso alvo={alvo} caso={c} {...d} />;
    case 'dms':
      return <DialogoDaDms alvo={alvo} caso={c} {...d} />;
  }
}
