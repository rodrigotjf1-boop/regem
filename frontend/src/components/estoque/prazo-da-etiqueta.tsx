'use client';

import { useEffect, useId, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { ApiError, getCategoria, handleApiError, podePerm } from '@/lib/api';
import { apiAlimentos } from '@/lib/api-alimentos';
import {
  chaveDoPrazo,
  emDias,
  pedeAlguem,
  prazoDaGaveta,
  type MudancaDoPrazo,
  type PrazoDaEtiqueta,
  type PrazosDaEtiqueta,
  type SituacaoDoPrazo,
} from '@/lib/prazo-da-etiqueta';
import { toast } from '@/lib/toast';

// O PRAZO DA ETIQUETA (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-7). A mesma lista
// em Cadastros › Cardápio › Avisos ao cliente e em Estoque › Etiquetas, e o aviso da gaveta "Gerar etiqueta". Só avisa: nada aqui impede de
// imprimir. O máximo, os textos e a ordem vêm do servidor; a troca vale para as próximas etiquetas, e o que já está colado não muda.

const TITULO = 'O prazo da etiqueta';
const FALHA = 'Não consegui conferir os prazos das etiquetas agora.';
/** Quantas linhas antes do "Ver todos". Quem pede atenção vem primeiro. */
const DE_INICIO = 8;
const GESTAO = ['presidente', 'gerente', 'supervisao', 'suporte'];

/** A régua das duas rotas: a gestão com "Estoque" vê, e com "Estoque: editar" muda. Quem recusa é o servidor. */
export const podeVerPrazos = (): boolean => GESTAO.includes(getCategoria() ?? '') && podePerm('estoque');
const podeMudarPrazo = (): boolean => podePerm('estoque', 'editar');

const CHIP: Record<SituacaoDoPrazo, readonly [Tom, string]> = {
  passou: ['aviso', 'Passa do máximo'],
  vai_passar: ['aviso', 'Vai passar'],
  dentro: ['ok', 'Dentro'],
  fabricante: ['neutro', 'Do fabricante'],
  sem_limite: ['neutro', 'Sem máximo'],
};
const QUEM_MUDA = 'Quem muda o prazo é quem tem a permissão “Estoque: editar”.';
const nomeComUso = (p: PrazoDaEtiqueta): string => (p.uso === 'aberto' ? `${p.nome}, depois de aberto` : p.nome);

export type LeituraDosPrazos = ReturnType<typeof usePrazosDaEtiqueta>;
/** 'falhou' = nada mudou e dá para tentar de novo; 'reler' = o cadastro mudou enquanto a tela estava aberta, e a lista foi relida. */
type Desfecho = 'feito' | 'reler' | 'falhou';
/** Lê os prazos e grava uma mudança por vez; a resposta já é a lista nova. `ligado` falso = quem não pode ver não pergunta. */
export function usePrazosDaEtiqueta(ligado: boolean) {
  const { l, carregar, trocar } = useLeitura<PrazosDaEtiqueta | null>(async () => (ligado ? apiAlimentos.prazos() : null), 0, FALHA);
  const [mudando, setMudando] = useState(false);
  const mudar = async (p: PrazoDaEtiqueta, corpo: MudancaDoPrazo, feito: string): Promise<Desfecho> => {
    if (mudando) return 'falhou';
    setMudando(true);
    try {
      trocar(await apiAlimentos.mudarPrazo(p.fonte, p.id, corpo));
      toast.success(feito);
      return 'feito';
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui mudar agora. Tente de novo.'), 9000);
      // Outra pessoa mudou antes, ou o cadastro saiu da lista: mostra como está agora.
      if (!(e instanceof ApiError) || (e.status !== 409 && e.status !== 404)) return 'falhou';
      carregar();
      return 'reler';
    } finally {
      setMudando(false);
    }
  };
  return { l, carregar, mudar, mudando };
}

const mudarPara = (p: PrazoDaEtiqueta): MudancaDoPrazo => ({ uso: p.uso, de: p.dias, para: p.mudarPara as number });
const feitoPara = (p: PrazoDaEtiqueta): string => `Prazo mudado para ${emDias(p.mudarPara as number)}.`;
const nomeDoTipo = (d: PrazosDaEtiqueta, id: string | null): string => d.opcoesDeTipo.find((o) => o.id === id)?.nome ?? '';
const feitoOTipo = (d: PrazosDaEtiqueta, id: string | null): string => (id ? `Tipo da comida: ${nomeDoTipo(d, id).toLowerCase()}.` : 'Tipo da comida em branco.');

/** O texto do alto: quantas passam e do que. As que só passariam pelo tipo que o nome lembra vêm à parte. */
function Resumo({ d }: { d: PrazosDaEtiqueta }) {
  const lembram = d.prazos.filter((p) => !p.pedeAtencao && p.sugestao?.passa).length;
  return (
    <>
      <span className="block">{d.faixa.texto}</span>
      {lembram > 0 && <span className="block">{lembram === 1 ? '1 passa do máximo se a comida for do tipo que o nome lembra.' : `${lembram} passam do máximo se a comida for do tipo que o nome lembra.`}</span>}
      {d.faixa.aviso && <span className={`block ${texto2}`}>{d.faixa.aviso}</span>}
    </>
  );
}

// ── a lista ───────────────────────────────────────────────

function Lista({ d, leitura, voltarPara }: { d: PrazosDaEtiqueta; leitura: LeituraDosPrazos; voltarPara: string }) {
  const base = useId();
  const [todos, setTodos] = useState(false);
  const [aberto, setAberto] = useState<PrazoDaEtiqueta | null>(null);
  const [trocando, setTrocando] = useState<PrazoDaEtiqueta | null>(null);
  const podeMudar = podeMudarPrazo();
  const linhas = todos ? d.prazos : d.prazos.slice(0, DE_INICIO);
  const nomeId = (p: PrazoDaEtiqueta) => `${base}-${chaveDoPrazo(p)}`;
  return (
    <>
      <ul className="divide-y divide-border">
        {linhas.map((p) => (
          <li key={chaveDoPrazo(p)} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <button
                  type="button"
                  id={nomeId(p)}
                  onClick={() => setAberto(p)}
                  className="min-h-11 min-w-0 break-words rounded text-left font-bold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
                >
                  {p.nome}
                </button>
                {p.uso === 'aberto' && <Selo>depois de aberto</Selo>}
                {p.fonte === 'ficha' && <Selo>ficha técnica</Selo>}
              </span>
              <span className={`block break-words text-sm ${texto2}`}>{p.texto}</span>
              {p.sugestao && (
                <span className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 break-words">{p.sugestao.texto}</span>
                  {podeMudar && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={leitura.mudando}
                      aria-label={`É isso: ${p.nome} é ${nomeDoTipo(d, p.sugestao.tipo).toLowerCase()}`}
                      onClick={async () => {
                        const tipo = p.sugestao!.tipo;
                        // O botão some com a resposta: o foco fica no nome da mesma linha.
                        if ((await leitura.mudar(p, { tipo }, feitoOTipo(d, tipo))) === 'feito') document.getElementById(nomeId(p))?.focus();
                      }}
                    >
                      É isso
                    </Button>
                  )}
                </span>
              )}
            </div>
            {podeMudar && p.mudarPara !== null ? (
              <Button type="button" size="sm" variant="outline" disabled={leitura.mudando} aria-label={`Mudar para ${p.mudarPara}: ${nomeComUso(p)}`} onClick={() => setTrocando(p)}>
                Mudar para {p.mudarPara}
              </Button>
            ) : (
              <Selo tom={CHIP[p.situacao][0]}>{CHIP[p.situacao][1]}</Selo>
            )}
          </li>
        ))}
      </ul>
      {d.prazos.length > DE_INICIO && (
        <Button type="button" variant="outline" size="sm" aria-expanded={todos} onClick={() => setTodos(!todos)}>
          {todos ? 'Mostrar menos' : `Ver todos os ${d.prazos.length}`}
        </Button>
      )}
      {!podeMudar && d.prazos.some((p) => p.mudarPara !== null) && <p className={`text-sm ${texto2}`}>{QUEM_MUDA}</p>}
      {d.faixa.fontes.map((f) => (
        <p key={f} className={`break-words text-xs ${texto2}`}>
          {f}
        </p>
      ))}
      {aberto && <GavetaDoPrazo d={d} de={aberto} leitura={leitura} podeMudar={podeMudar} aoFechar={() => setAberto(null)} voltarPara={voltarPara} />}
      {trocando && <TrocarPrazo d={d} p={trocando} leitura={leitura} aoFechar={() => setTrocando(null)} voltarPara={voltarPara} />}
    </>
  );
}

/** O cartão de Cadastros › Cardápio › Avisos ao cliente. */
export function CartaoDoPrazo({ leitura }: { leitura: LeituraDosPrazos }) {
  const titulo = useId();
  const { l, carregar } = leitura;
  if (l.tipo === 'ok' && !l.v) return null;
  return (
    <Card className="space-y-3 p-4">
      <h2 id={titulo} tabIndex={-1} className="font-display text-lg font-bold outline-none">
        {TITULO}
      </h2>
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.v && (
        <>
          {l.velha && <Falhou msg={`${l.velha} Mostrando a última leitura.`} tentar={carregar} />}
          <Faixa tom={l.v.faixa.tom === 'atencao' ? 'aviso' : l.v.faixa.tom}>
            <Resumo d={l.v} />
          </Faixa>
          <Lista d={l.v} leitura={leitura} voltarPara={titulo} />
        </>
      )}
    </Card>
  );
}

/** Estoque › Etiquetas: uma linha, e só quando algum prazo pede atenção. A lista abre na gaveta. */
export function FaixaDoPrazo({ leitura, voltarPara }: { leitura: LeituraDosPrazos; voltarPara: string }) {
  const titulo = useId();
  const [aberta, setAberta] = useState(false);
  const { l, carregar } = leitura;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  if (l.tipo !== 'ok' || !l.v) return null;
  const d = l.v;
  return (
    <>
      {d.prazos.some(pedeAlguem) && (
        <Faixa tom="aviso">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 basis-64">
              <Resumo d={d} />
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setAberta(true)}>
              Conferir os prazos
            </Button>
          </div>
        </Faixa>
      )}
      {aberta && (
        <Gaveta titulo={TITULO} aoFechar={() => setAberta(false)} voltarPara={voltarPara}>
          <div className="space-y-3">
            <p id={titulo} tabIndex={-1} className="text-sm outline-none">
              <Resumo d={d} />
            </p>
            {l.velha && <Falhou msg={`${l.velha} Mostrando a última leitura.`} tentar={carregar} />}
            <Lista d={d} leitura={leitura} voltarPara={titulo} />
          </div>
        </Gaveta>
      )}
    </>
  );
}

// ── mudar o prazo ─────────────────────────────────────────

function TrocarPrazo({ d, p, leitura, aoFechar, voltarPara }: { d: PrazosDaEtiqueta; p: PrazoDaEtiqueta; leitura: LeituraDosPrazos; aoFechar: () => void; voltarPara: string }) {
  return (
    <Dialogo
      titulo={`Mudar o prazo: ${nomeComUso(p)}?`}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button
            type="button"
            data-foco-inicial
            className={BOTAO_DO_PE}
            disabled={leitura.mudando}
            onClick={async () => {
              // Sem resposta, o diálogo fica aberto para tentar de novo.
              if ((await leitura.mudar(p, mudarPara(p), feitoPara(p))) !== 'falhou') aoFechar();
            }}
          >
            {leitura.mudando ? 'Mudando…' : 'Mudar'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Pares>
          <Par rotulo="Hoje">{emDias(p.dias)}</Par>
          <Par rotulo="Fica">
            {emDias(p.mudarPara as number)}
            {p.maximo && <span className={`block text-xs ${texto2}`}>{p.maximo}</span>}
          </Par>
          <Par rotulo="Vale para">{d.variasLojas ? 'As próximas etiquetas, em todas as lojas' : 'As próximas etiquetas'}</Par>
        </Pares>
        <p className={texto2}>{d.dicaDaTroca}</p>
        {p.regra && <p className={`break-words text-xs ${texto2}`}>{p.regra}</p>}
      </div>
    </Dialogo>
  );
}

// ── um produto, com os dois prazos e o tipo da comida ───────

function GavetaDoPrazo({
  d,
  de,
  leitura,
  podeMudar,
  aoFechar,
  voltarPara,
}: {
  d: PrazosDaEtiqueta;
  de: PrazoDaEtiqueta;
  leitura: LeituraDosPrazos;
  podeMudar: boolean;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const campo = useId();
  const linhas = d.prazos.filter((p) => p.fonte === de.fonte && p.id === de.id).sort((a, b) => Number(a.uso === 'aberto') - Number(b.uso === 'aberto'));
  const gravado = linhas[0]?.tipo ?? null;
  const [tipo, setTipo] = useState<string | null>(gravado);
  const [trocando, setTrocando] = useState<PrazoDaEtiqueta | null>(null);
  const { mudando, mudar } = leitura;
  const sugestao = linhas.find((p) => p.sugestao)?.sugestao ?? null;
  const exemplo = d.opcoesDeTipo.find((o) => o.id === (tipo ?? 'pronta'))?.exemplo;
  // O botão tocado some com a resposta: o foco volta ao primeiro campo da gaveta, que só o aceita depois de ligado de novo.
  const [voltarAoCampo, setVoltarAoCampo] = useState(false);
  useEffect(() => {
    if (!voltarAoCampo || mudando) return;
    document.getElementById(campo)?.focus();
    setVoltarAoCampo(false);
  }, [voltarAoCampo, mudando, campo]);
  const gravar = async (p: PrazoDaEtiqueta, corpo: MudancaDoPrazo, feito: string): Promise<boolean> => {
    const deu = (await mudar(p, corpo, feito)) === 'feito';
    if (deu) setVoltarAoCampo(true);
    return deu;
  };
  const guardar = async (novo: string | null) => {
    if (await gravar(linhas[0], { tipo: novo }, feitoOTipo(d, novo))) setTipo(novo);
  };
  return (
    <Gaveta
      titulo={de.nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      {linhas.length === 0 ? (
        <p className="text-sm">Este cadastro saiu da lista das etiquetas.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="space-y-2">
            <Label htmlFor={campo}>Que comida é esta?</Label>
            <Select id={campo} value={tipo ?? ''} disabled={!podeMudar || mudando} onChange={(e) => setTipo(e.target.value || null)}>
              <option value="">Ainda não escolhido</option>
              {d.opcoesDeTipo.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.nome}
                </option>
              ))}
            </Select>
            <p className={`break-words text-xs ${texto2}`}>{tipo ? exemplo : 'Sem o tipo, comparo com o prazo da comida pronta.'}</p>
            {tipo !== gravado ? (
              <Button type="button" size="sm" disabled={mudando} onClick={() => guardar(tipo)}>
                {mudando ? 'Guardando…' : 'Guardar o tipo'}
              </Button>
            ) : (
              sugestao &&
              podeMudar && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words">{sugestao.texto}</span>
                  <Button type="button" size="sm" variant="outline" disabled={mudando} onClick={() => guardar(sugestao.tipo)}>
                    É isso
                  </Button>
                </div>
              )
            )}
          </div>
          {linhas.map((p) => (
            <Secao key={p.uso} titulo={p.uso === 'aberto' ? 'Depois de aberto' : linhas.length > 1 ? 'Fechado' : 'O prazo'}>
              <Faixa tom={p.pedeAtencao ? 'aviso' : p.situacao === 'dentro' ? 'ok' : 'neutro'}>{p.texto}</Faixa>
              {p.doFabricante === 'comprado_pronto' && (
                <p className={texto2}>É um produto comprado pronto, ligado ao estoque e sem ficha técnica. Enquanto está fechado, vale a data que o fabricante imprimiu.</p>
              )}
              {p.doFabricante === 'dito' && <p className={texto2}>Alguém da loja disse que este é o prazo do fabricante. Se o número mudar, pergunto de novo.</p>}
              {p.regra && <p className={`break-words text-xs ${texto2}`}>{p.regra}</p>}
              {podeMudar && p.mudarPara !== null && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={mudando} onClick={() => setTrocando(p)}>
                    Mudar para {emDias(p.mudarPara)}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={mudando} onClick={() => gravar(p, { uso: p.uso, de: p.dias, fabricante: true }, 'Anotado: o prazo é do fabricante.')}>
                    O prazo é do fabricante
                  </Button>
                </div>
              )}
              {podeMudar && p.doFabricante === 'dito' && (
                <Button type="button" size="sm" variant="outline" disabled={mudando} onClick={() => gravar(p, { uso: p.uso, de: p.dias, fabricante: false }, 'Anotado: o prazo não é do fabricante.')}>
                  Não é do fabricante
                </Button>
              )}
            </Secao>
          ))}
          {!podeMudar && <p className={texto2}>{QUEM_MUDA}</p>}
          <p className={`text-xs ${texto2}`}>
            {d.variasLojas && 'O tipo e o prazo valem para todas as lojas. '}
            {de.fonte === 'produto' && 'Para pôr outro número de dias, mude no cadastro do produto, em Cadastros › Cardápio.'}
          </p>
        </div>
      )}
      {trocando && <TrocarPrazo d={d} p={trocando} leitura={leitura} aoFechar={() => setTrocando(null)} voltarPara={campo} />}
    </Gaveta>
  );
}

// ── a hora de imprimir ────────────────────────────────────

/**
 * O aviso da gaveta "Gerar etiqueta": muda com um toque, diz que o prazo é do fabricante, ou imprime assim mesmo. Some quando não há o que
 * avisar, quando a loja desligou o ajuste e quando os prazos não foram lidos: gerar a etiqueta não depende desta leitura.
 */
export function AvisoDoPrazo({
  leitura,
  fonteKey,
  tipoUso,
  desdeAFabricacao,
  aoMudar,
}: {
  leitura: LeituraDosPrazos;
  fonteKey: string;
  tipoUso: 'novo' | 'usado';
  desdeAFabricacao: number;
  /** O aviso some com a resposta: quem chamou diz para onde vai o foco. */
  aoMudar: () => void;
}) {
  const { l, mudar, mudando } = leitura;
  const d = l.tipo === 'ok' ? l.v : null;
  const p = d?.avisarAoImprimir ? prazoDaGaveta(d.prazos, fonteKey, tipoUso, desdeAFabricacao) : null;
  const pede = p !== null && pedeAlguem(p);
  // A linha falada fica sempre no mesmo lugar da árvore: é a mudança do texto dela que o leitor de tela diz quando a pessoa
  // escolhe o produto.
  const falado = (
    <p role="status" className="sr-only">
      {pede ? (p.aviso ?? p.sugestao?.texto) : ''}
    </p>
  );
  const gravar = async (corpo: MudancaDoPrazo, feito: string) => {
    if (p && (await mudar(p, corpo, feito)) === 'feito') aoMudar();
  };
  return (
    <>
      {falado}
      {d && pede && (
        <Faixa tom="aviso">
          <div className="space-y-2">
            {p.aviso && <p>{p.aviso}</p>}
            {p.sugestao && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words">{p.sugestao.texto}</span>
                <Button type="button" size="sm" variant="outline" disabled={mudando} onClick={() => gravar({ tipo: p.sugestao!.tipo }, feitoOTipo(d, p.sugestao!.tipo))}>
                  É isso
                </Button>
              </div>
            )}
            {p.mudarPara !== null && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={mudando} onClick={() => gravar(mudarPara(p), feitoPara(p))}>
                  Mudar para {emDias(p.mudarPara)}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={mudando} onClick={() => gravar({ uso: p.uso, de: p.dias, fabricante: true }, 'Anotado: o prazo é do fabricante.')}>
                  O prazo é do fabricante
                </Button>
              </div>
            )}
            <p className={`text-xs ${texto2}`}>
              Dá para imprimir assim mesmo.{p.mudarPara !== null && ` Mudar o prazo vale para esta e para as próximas etiquetas${d.variasLojas ? ', em todas as lojas' : ''}.`}
            </p>
          </div>
        </Faixa>
      )}
    </>
  );
}
