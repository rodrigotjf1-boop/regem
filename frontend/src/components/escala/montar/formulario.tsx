'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Selo, texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/convocacao/pecas';
import { cn } from '@/lib/utils';
import { GavetaDaRegra } from '@/components/escala/regras/gaveta-da-regra';
import { ConversaDaEscala } from '@/components/escala/conversa/conversa-da-escala';
import { ConversaDesligada, DesligarConversa } from '@/components/escala/conversa/conversa-desligada';
import { useEstadoDaConversa } from '@/components/escala/conversa/usar-conversa';
import { quantasEsperam, textoDoGuardado, type ItemDaConversa } from '@/lib/conversa-da-escala';
import { dataCurta, periodo, valeDaRegra, type RegraDaEscala, type RegrasDaEscala } from '@/lib/regras-da-escala';
import { mesQueVem, MODOS, periodoDoEndereco, quantosDias, somarDias, type ModoDaMontagem, type PreparoDaMontagem } from '@/lib/escala-montagem';
import type { ErroDoPedido } from './montar-escala';

// O QUE VAI SER MONTADO (protótipo, "Montar pela conversa"): com a conversa ligada (fase E4), ela fica ao lado e preenche o período,
// quem fica de fora e as regras; desligada, a faixa diz o preço e quem liga, e o formulário funciona igual. O período, quem entra —
// com quem não entra e por quê, do servidor — e as regras que vão valer, com "Mudar" e "Nova regra" na mesma gaveta das Regras da
// escala. Com a escala que já existe no período (fase E3), o que fazer com ela: mudar só o necessário (o padrão), cumprir as
// preferências ou refazer.

export type PedidoDaTela = { lojaId: string; de: string; ate: string; pessoas: string[]; modo: ModoDaMontagem };

export function FormularioDaMontagem({
  inicial,
  busca,
  montando,
  erro,
  conversa,
  aoConversar,
  aoMontar,
  aoAbrir,
}: {
  inicial: Omit<PedidoDaTela, 'lojaId'> | null;
  /** O que veio no endereço ("Resolver pelo Regem" traz o período). */
  busca: string;
  montando: boolean;
  erro: ErroDoPedido | null;
  /** A conversa guardada em `montar-escala` (vale só para a loja dela). */
  conversa: { lojaId: string; itens: ItemDaConversa[] };
  aoConversar: (lojaId: string, f: (itens: ItemDaConversa[]) => ItemDaConversa[]) => void;
  aoMontar: (p: PedidoDaTela) => void;
  aoAbrir: (id: string) => void;
}) {
  const id = useId();
  const [p, setP] = useState<PreparoDaMontagem | null>(null);
  const [falha, setFalha] = useState<{ texto: string; escolherLoja: boolean } | null>(null);
  const [de, setDe] = useState(inicial?.de ?? '');
  const [ate, setAte] = useState(inicial?.ate ?? '');
  const [modo, setModo] = useState<ModoDaMontagem>(inicial?.modo ?? 'menor_mudanca');
  // Quem a pessoa desmarcou (e não quem marcou): quem entrar no cadastro depois já vem marcado.
  const [fora, setFora] = useState<Set<string>>(new Set());
  const [regras, setRegras] = useState<{ dados: RegrasDaEscala; regra: RegraDaEscala | null; vez: number } | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [mostrarFalta, setMostrarFalta] = useState(false);
  const leitura = useRef(soAMaisNova()).current;
  const primeira = useRef(true);
  const ia = useEstadoDaConversa();

  const ler = useCallback(() => {
    setFalha(null);
    void leitura(
      () => api.escalaPreparoDaMontagem(),
      (r) => {
        setP(r);
        if (!primeira.current) return;
        primeira.current = false;
        if (inicial) setFora(new Set(r.pessoas.filter((x) => !inicial.pessoas.includes(x.id)).map((x) => x.id)));
        else {
          const pedido = periodoDoEndereco(busca, r) ?? mesQueVem(somarDias(r.amanha, -1));
          setDe(pedido.de);
          setAte(pedido.ate);
        }
      },
      (e) => setFalha({ texto: e instanceof Error && e.message ? e.message : 'Tente de novo.', escolherLoja: e instanceof ApiError && e.code === 'ESCOLHA_A_LOJA' }),
    );
    // `inicial` e `busca` só valem na primeira leitura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leitura]);
  useEffect(() => {
    ler();
    return () => leitura.invalidar();
  }, [ler, leitura]);
  // A recusa de alguém que não pode mais entrar: a lista de quem entra vem de novo.
  useEffect(() => {
    if (erro?.pessoas) ler();
  }, [erro, ler]);

  /** Abre a gaveta com a regra lida AGORA (a versão de agora). */
  const abrirRegra = async (qual: string | null) => {
    if (abrindo) return;
    setAbrindo(true);
    try {
      const dados = await api.escalaRegrasDaLoja();
      const regra = qual ? (dados.regras.find((r) => r.id === qual) ?? null) : null;
      if (qual && !regra) {
        toast.info('Esta regra foi excluída.');
        ler();
      } else setRegras((g) => ({ dados, regra, vez: (g?.vez ?? 0) + 1 }));
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Não deu para ler as regras agora.');
    } finally {
      setAbrindo(false);
    }
  };

  if (falha && !p)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
        <span className="min-w-0 flex-1 basis-56">
          {falha.escolherLoja ? (
            falha.texto
          ) : (
            <>
              <b className="block">Não deu para abrir a montagem agora.</b>
              {falha.texto}
            </>
          )}
        </span>
        <Button variant="outline" onClick={ler}>
          Tentar de novo
        </Button>
      </div>
    );
  // Espera saber se a conversa está ligada: o formulário não muda de lugar depois de aparecer.
  if (!p || !ia.pronta) return <SkeletonList rows={5} />;

  const entram = p.pessoas.filter((x) => !fora.has(x.id));
  const falta = !de
    ? 'Escolha o primeiro dia.'
    : !ate
      ? 'Escolha o último dia.'
      : de < p.amanha
        ? 'A montagem começa de amanhã em diante: o dia de hoje e os que passaram não mudam por aqui.'
        : ate < de
          ? 'O último dia vem antes do primeiro.'
          : quantosDias(de, ate) > p.maxDias
            ? `Monte até ${p.maxDias} dias de cada vez.`
            : entram.length === 0
              ? 'Marque quem entra na montagem.'
              : null;
  const quantasRegras = p.regras.length;
  const itens = conversa.lojaId === p.loja.id ? conversa.itens : [];
  const esperam = quantasEsperam(itens);
  // A escala que já existe no período: só aí há o que mudar ou refazer.
  const haEscala = !!p.escaladoAte && !!de && de <= p.escaladoAte;
  const ateOFim = p.escaladoAte && p.escaladoAte >= p.amanha ? periodoDoEndereco('refazer=1', p) : null;

  return (
    <div className="space-y-4">
      <p className={`max-w-3xl text-sm ${texto2}`}>
        O Regem monta o período inteiro cumprindo a lei e as regras desta loja, e mostra a prévia. Nada vai para a escala antes de você publicar.
      </p>
      {p.ultima && (p.ultima.situacao === 'pronta' || p.ultima.situacao === 'montando') && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <Faixa tom="info" titulo={p.ultima.situacao === 'pronta' ? 'Há uma montagem esperando ser publicada.' : 'Há uma montagem em andamento.'}>
              {periodo(p.ultima.de, p.ultima.ate)}
              {p.ultima.criadoPorNome ? `, de ${p.ultima.criadoPorNome}` : ''}.
            </Faixa>
          </div>
          <Button size="sm" variant="outline" onClick={() => aoAbrir(p.ultima?.id as string)}>
            Abrir
          </Button>
        </div>
      )}
      {ia.estado && !ia.ligada && <ConversaDesligada estado={ia.estado} aoMudar={ia.setEstado} />}
      {ia.falha && !ia.estado && (
        <p role="status" className={`text-sm ${texto2}`}>
          Não deu para ver se a conversa com IA está ligada; o formulário funciona igual.{' '}
          <button type="button" className="min-h-6 underline underline-offset-4" onClick={ia.ler}>
            Tentar de novo
          </button>
        </p>
      )}
      <div className={cn('grid grid-cols-1 items-start gap-4', ia.ligada && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
        {ia.ligada && ia.estado && (
          <Card className="min-w-0 space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 basis-40 font-display text-lg font-bold">
                Conversa <Selo tom="info">IA da empresa</Selo>
              </h2>
              <DesligarConversa estado={ia.estado} aoMudar={ia.setEstado} />
            </div>
            {itens.length === 0 && (
              <p className={`text-sm ${texto2}`}>Diga como a escala tem que ser, do seu jeito. O Regem mostra o que entendeu como regras, e elas só valem depois do seu &quot;Está certo&quot;.</p>
            )}
            <ConversaDaEscala
              lojaId={p.loja.id}
              itens={itens}
              aoMudar={(f) => aoConversar(p.loja.id, f)}
              restam={ia.estado.restam}
              aoRestar={ia.aoRestar}
              periodo={{ de, ate }}
              rotulo="Escreva para o Regem"
              exemplo="Ex.: monta fevereiro. Ninguém folga sexta e sábado, e a Marta e a Rosa nunca folgam no mesmo dia."
              enviar="Enviar"
              aoPreencher={(periodoDito, semEstas) => {
                if (periodoDito) {
                  setDe(periodoDito.de);
                  setAte(periodoDito.ate);
                }
                if (semEstas.length) setFora((f) => new Set([...f, ...semEstas]));
              }}
              aoGuardar={(g) => {
                toast.success(textoDoGuardado(g));
                ler();
              }}
              aoFecharPorta={ia.ler}
            />
          </Card>
        )}
        <form
          className={cn('grid min-w-0 grid-cols-1 items-start gap-4', !ia.ligada && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}
          onSubmit={(e) => {
            e.preventDefault();
            if (montando) return;
            if (falta) return setMostrarFalta(true);
            aoMontar({ lojaId: p.loja.id, de, ate, pessoas: entram.map((x) => x.id), modo: haEscala ? modo : 'menor_mudanca' });
          }}
        >
          <Card className="min-w-0 space-y-5 p-4 sm:p-5">
            <h2 className="font-display text-lg font-bold">O que vai ser montado</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-de`}>De</Label>
                <Input id={`${id}-de`} type="date" min={p.amanha} value={de} onChange={(e) => setDe(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-ate`}>Até</Label>
                <Input id={`${id}-ate`} type="date" min={de || p.amanha} value={ate} onChange={(e) => setAte(e.target.value)} />
              </div>
            </div>
            {ateOFim && (de !== ateOFim.de || ate !== ateOFim.ate) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-11 whitespace-normal text-left"
                onClick={() => {
                  setDe(ateOFim.de);
                  setAte(ateOFim.ate);
                }}
              >
                {ateOFim.ate === p.escaladoAte ? 'Usar de amanhã até o fim da escala' : `Usar de amanhã em diante, ${p.maxDias} dias`} ({periodo(ateOFim.de, ateOFim.ate)})
              </Button>
            )}
            {haEscala && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Já há escala neste período (até {dataCurta(p.escaladoAte as string)}). O que fazer com ela?</legend>
                {MODOS.map((x) => (
                  <label
                    key={x.v}
                    className={cn(
                      'flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-ring',
                      modo === x.v ? 'border-foreground bg-secondary' : 'border-input bg-card',
                    )}
                  >
                    <input type="radio" name={`${id}-modo`} className="mt-1 h-4 w-4 flex-none accent-primary" checked={modo === x.v} onChange={() => setModo(x.v)} />
                    <span className="min-w-0 break-words">
                      <b>{x.nome}</b> {x.v === 'menor_mudanca' && <Selo tom="ok">recomendado</Selo>}
                      <span className={`block text-xs ${texto2}`}>{x.texto}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="space-y-1.5" role="group" aria-labelledby={`${id}-quem`}>
              <p id={`${id}-quem`} className="text-sm font-medium">
                Quem entra ({entram.length} de {p.pessoas.length})
              </p>
              {p.pessoas.length === 0 ? (
                <p className={`text-sm ${texto2}`}>Ninguém desta loja tem função e turno na escala ainda. Coloque cada pessoa na Escala uma vez e volte aqui.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {p.pessoas.map((x) => {
                    const entra = !fora.has(x.id);
                    return (
                      <label
                        key={x.id}
                        className={cn(
                          'inline-flex min-h-11 max-w-full items-center gap-2 rounded-md border px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-ring',
                          entra ? 'border-foreground bg-secondary font-semibold' : 'border-input bg-card',
                        )}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 flex-none accent-primary"
                          checked={entra}
                          onChange={(e) =>
                            setFora((f) => {
                              const n = new Set(f);
                              if (e.target.checked) n.delete(x.id);
                              else n.add(x.id);
                              return n;
                            })
                          }
                        />
                        <span className="min-w-0 break-words">
                          {x.nome} <span className={`text-xs font-normal ${texto2}`}>{x.funcao}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              <p className={`text-xs ${texto2}`}>Quem está de férias ou afastada no período fica de fora sozinha, nos dias dela. Quem você desmarcar mantém a escala que já tem.</p>
            </div>
            {p.fora.length > 0 && (
              <details className="rounded-lg border border-border p-3 text-sm">
                <summary className="min-h-6 cursor-pointer font-semibold">
                  {p.fora.length} {p.fora.length === 1 ? 'pessoa não entra' : 'pessoas não entram'} na montagem
                </summary>
                <ul className="mt-2 space-y-1.5">
                  {p.fora.map((x) => (
                    <li key={x.id} className="break-words">
                      <b>{x.nome}</b> · {x.motivo}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {erro && (
              <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <span className="min-w-0 flex-1 basis-56 break-words">
                  {erro.texto}
                  {erro.pessoas?.map((x) => (
                    <span key={x.id} className="block">
                      <b>{x.nome ?? 'Uma pessoa'}</b>: {x.motivo}
                    </span>
                  ))}
                </span>
                {erro.montagemId && (
                  <Button type="button" size="sm" variant="outline" onClick={() => aoAbrir(erro.montagemId as string)}>
                    Acompanhar
                  </Button>
                )}
              </div>
            )}
            {esperam > 0 && (
              <p role="status" className="break-words rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
                {esperam === 1 ? '1 regra da conversa ainda espera' : `${esperam} regras da conversa ainda esperam`} o seu &quot;Está certo&quot;: sem ele, não {esperam === 1 ? 'entra' : 'entram'} nesta montagem.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={montando}>
                {montando ? 'Montando…' : 'Montar a escala'}
              </Button>
              {falta && mostrarFalta && (
                <span role="alert" className="min-w-0 break-words text-sm text-destructive">
                  {falta}
                </span>
              )}
            </div>
          </Card>

          <Card className="min-w-0 space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 flex-1 basis-40 font-display text-lg font-bold">
                Regras desta montagem <span className="font-mono text-sm">{quantasRegras}</span>
              </h2>
              <Button type="button" size="sm" variant="outline" disabled={abrindo} onClick={() => void abrirRegra(null)}>
                ＋ Nova regra
              </Button>
            </div>
            {falha && (
              <p role="alert" className="text-sm text-destructive">
                Não deu para atualizar as regras: a lista pode estar atrasada.{' '}
                <button type="button" className="min-h-6 underline underline-offset-4" onClick={ler}>
                  Tentar de novo
                </button>
              </p>
            )}
            {quantasRegras === 0 ? (
              <p className={`text-sm ${texto2}`}>
                Nenhuma regra desta loja ainda: a montagem segue só a lei e não sabe quanta gente cada dia pede. Acrescente pelo menos o mínimo do dia.
              </p>
            ) : (
              <ul className="space-y-2">
                {p.regras.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-start gap-2 rounded-lg border border-border p-3 text-sm">
                    <div className="min-w-0 flex-1 basis-56 space-y-1">
                      <p className="break-words">
                        <b>{r.nomeDoTipo}</b> · {r.resumo}
                      </p>
                      {(r.forca === 'preferencia' || valeDaRegra(r)) && (
                        <p className={`flex flex-wrap items-center gap-2 text-xs ${texto2}`}>
                          {r.forca === 'preferencia' && <Selo tom="aviso">preferência</Selo>}
                          {valeDaRegra(r)}
                        </p>
                      )}
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={abrindo} aria-label={`Mudar a regra ${r.nomeDoTipo}: ${r.resumo}`} onClick={() => void abrirRegra(r.id)}>
                      Mudar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {p.regrasDeOutraVersao > 0 && (
              <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
                {p.regrasDeOutraVersao} {p.regrasDeOutraVersao === 1 ? 'regra é' : 'regras são'} de uma versão mais nova do Regem e não {p.regrasDeOutraVersao === 1 ? 'entra' : 'entram'} nesta montagem.
              </p>
            )}
            <details className="rounded-lg border border-border p-3 text-sm">
              <summary className="min-h-6 cursor-pointer font-semibold">Da lei · {p.lei.length} regras fixas, sempre ligadas</summary>
              <ul className="mt-2 space-y-1.5">
                {p.lei.map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
                    <span className="min-w-0 break-words">{t}</span>
                  </li>
                ))}
              </ul>
            </details>
            <Link href="/escala/regras" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-auto min-h-11 whitespace-normal')}>
              Ver todas as regras da escala
            </Link>
          </Card>
        </form>
      </div>

      {regras && (
        <GavetaDaRegra
          key={`regra-${regras.regra?.id ?? 'nova'}-${regras.vez}`}
          dados={regras.dados}
          regra={regras.regra}
          aoFechar={() => setRegras(null)}
          aoSalvar={() => {
            setRegras(null);
            ler();
          }}
          aoAbrirAtual={(qual) => void abrirRegra(qual)}
        />
      )}
    </div>
  );
}
