'use client';

import { Ajustes, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { cn } from '@/lib/utils';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ONDE CADA DOCUMENTO SAI (central de impressão, fase 2; mockup `mockups/regem-impressao-onde-sai.html`).
// Cada documento tem uma lista de impressoras, cada uma com as suas vias (decisões do dono, 17/10/2026:
// "1A 2A 3A" e "mais de um local para sair"). Quem decide é o servidor (`common/regras-impressao.ts`);
// a tela só escolhe. Documento sem regra segue o caminho de sempre — e a tela diz qual é.
//
// Cada documento é um ajuste "livre" da tela de ajustes: o valor é a regra em texto (JSON, chaves em
// ordem fixa) ou "sem" (sem regra). A diferença entre o da tela e o gravado é o que está pendente.

export type Alvo = { id: string; vias: number };
type Balcao = { pdv: boolean; pdvVias: number; impressoras: Alvo[] };
type Delivery = { impressoras: Alvo[] };
/** Retirada, comanda do entregador e cancelamento do delivery: nas mesmas do delivery (o padrão) ou numa lista própria. */
type MesmasOuLista = { mesmasDoDelivery: boolean; impressoras: Alvo[] };
/**
 * A retirada também escolhe QUANDO sai (pedido do dono, 24/12/2026: "a via só sai depois que o atendente de qualquer PDV clica em
 * entregue ou recebe o pagamento"): `naEntrega` = na impressora do PDV que entrega ou cobra, e nada na chegada. A lista fica
 * guardada, sem uso, para voltar a ela (`viaDaRetiradaNaEntrega` no servidor; a chave só existe ligada).
 */
type Retirada = MesmasOuLista & { naEntrega?: true };
/** Caixa do delivery (22/12/2026): a lista dele, sem herdar a do delivery; vazia = o caminho de sempre. */
type CaixaDelivery = { impressoras: Alvo[] };
export type Documento = 'balcao' | 'delivery' | 'retirada' | 'entregador' | 'cancelamento_delivery' | 'caixa_delivery';
export const SEM = 'sem';
const VIAS_MAX = 5;

const lista = (v: any): Alvo[] => (Array.isArray(v) ? v : []).filter((a) => a && typeof a.id === 'string').map((a) => ({ id: a.id, vias: Math.min(VIAS_MAX, Math.max(1, Math.floor(Number(a.vias) || 1))) }));
/** A regra salva → o valor do ajuste (o mesmo texto para a mesma regra: chaves sempre na mesma ordem). */
export function valorDaRegra(doc: Documento, r: any): string {
  if (!r || typeof r !== 'object') return SEM;
  if (doc === 'balcao') {
    const b: Balcao = { pdv: r.pdv !== false, pdvVias: lista([{ id: 'x', vias: r.pdvVias }])[0].vias, impressoras: lista(r.impressoras) };
    return !b.pdv && !b.impressoras.length ? SEM : JSON.stringify(b);
  }
  if (doc === 'delivery' || doc === 'caixa_delivery') {
    const d: Delivery | CaixaDelivery = { impressoras: lista(r.impressoras) };
    return d.impressoras.length ? JSON.stringify(d) : SEM;
  }
  const e: MesmasOuLista = { mesmasDoDelivery: r.mesmasDoDelivery !== false, impressoras: lista(r.impressoras) };
  // "Na entrega" (só a retirada) nunca é "sem regra": a chave vai no fim, sempre na mesma ordem.
  if (doc === 'retirada' && r.naEntrega === true) return JSON.stringify({ ...e, naEntrega: true } satisfies Retirada);
  return e.mesmasDoDelivery ? SEM : JSON.stringify(e); // "nas mesmas do delivery" é o padrão (2A; retirada, 20/10)
}
/** O valor do ajuste → o que vai para o servidor (`null` = volta a "sem regra"). */
export function regraDoValor(v: Valor | undefined): any {
  return !v || v === SEM ? null : JSON.parse(String(v));
}
const ler = <T,>(v: Valor | undefined, padrao: T): T => (v && v !== SEM ? (JSON.parse(String(v)) as T) : padrao);

type Impressora = { id: string; nome: string; ativo?: boolean; fazCupom?: boolean; fazEtiqueta?: boolean; conexao?: string | null; host?: string | null; estacaoId?: string | null };

/** Onde a impressora fica, em palavras: a estação do PC, o servidor da loja ou a rede. */
function onde(p: Impressora, estacoes: Map<string, string>): string {
  if (p.conexao === 'local') return p.estacaoId ? `USB · ${estacoes.get(p.estacaoId) ?? 'num PC com estação'}` : 'no servidor da loja';
  return p.host ? `rede · ${p.host}` : 'rede';
}

/** Lista de marcar: cada impressora com as suas vias. `extra` = a "impressora do PDV que vendeu". */
function Marcar({
  id,
  rotulo,
  impressoras,
  estacoes,
  marcadas,
  aoMudar,
  extra,
}: {
  id: string;
  rotulo: string;
  impressoras: Impressora[];
  estacoes: Map<string, string>;
  marcadas: Alvo[];
  aoMudar: (lista: Alvo[]) => void;
  extra?: { rotulo: string; detalhe: string; ligado: boolean; vias: number; aoMudar: (ligado: boolean, vias: number) => void };
}) {
  const vias = (n: number, mudar: (n: number) => void, idCampo: string, nome: string) => (
    <label htmlFor={idCampo} className={`flex items-center gap-1.5 text-sm ${texto2}`}>
      vias
      <select
        id={idCampo}
        aria-label={`Vias na ${nome}`}
        value={n}
        onChange={(e) => mudar(Number(e.target.value))}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {Array.from({ length: VIAS_MAX }, (_, i) => i + 1).map((k) => <option key={k} value={k}>{k}</option>)}
      </select>
    </label>
  );
  const linha = (chave: string, nome: string, detalhe: string, ligado: boolean, n: number, mudar: (ligado: boolean, n: number) => void, fora?: boolean) => (
    <li key={chave} className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2', ligado ? 'border-primary bg-primary/10' : 'border-border')}>
      <label htmlFor={`${id}-${chave}`} className="flex min-w-[12rem] flex-1 items-start gap-2">
        <input id={`${id}-${chave}`} type="checkbox" className="mt-1 h-4 w-4 flex-none accent-primary" checked={ligado} onChange={(e) => mudar(e.target.checked, n)} />
        {/* O nome com a largura toda; onde fica, embaixo (em 375 px o nome quebrava no meio da palavra). */}
        <span className="min-w-0">
          <span className="block break-words font-semibold">{nome}</span>
          <span className={`block text-xs ${texto2}`}>{detalhe}</span>
          {fora && <Selo tom="aviso">fora da lista de cupom</Selo>}
        </span>
      </label>
      {ligado && vias(n, (k) => mudar(true, k), `${id}-${chave}-vias`, nome)}
    </li>
  );
  const pega = (pid: string) => marcadas.find((a) => a.id === pid);
  const mudar = (pid: string) => (ligado: boolean, n: number) =>
    aoMudar(ligado ? [...marcadas.filter((a) => a.id !== pid), { id: pid, vias: n }] : marcadas.filter((a) => a.id !== pid));
  const naLista = new Set(impressoras.map((p) => p.id));
  return (
    <ul className="grid gap-1.5" role="group" aria-label={rotulo}>
      {extra && linha('pdv', extra.rotulo, extra.detalhe, extra.ligado, extra.vias, extra.aoMudar)}
      {impressoras.map((p) => linha(p.id, p.nome, onde(p, estacoes), !!pega(p.id), pega(p.id)?.vias ?? 1, mudar(p.id)))}
      {/* Marcada antes e que saiu da lista (desmarcaram "Cupom do cliente"): aparece para poder tirar. */}
      {marcadas.filter((a) => !naLista.has(a.id)).map((a) => linha(a.id, 'Impressora fora da lista', 'desmarque para tirar', true, a.vias, mudar(a.id), true))}
    </ul>
  );
}

export function OndeCadaDocumento({
  impressoras,
  estacoes,
  valores,
  salvos,
  aoMudar,
  aoSalvar,
  aoDescartar,
  salvando,
  erro,
  pode,
}: {
  impressoras: Impressora[];
  estacoes: Map<string, string>;
  valores: Valores;
  salvos: Valores;
  aoMudar: (chave: string, v: Valor) => void;
  aoSalvar: () => void;
  aoDescartar: () => void;
  salvando: boolean;
  erro: string;
  pode: boolean;
}) {
  // As de cupom em uso (a de etiqueta não entra): é delas que se escolhe.
  const deCupom = impressoras.filter((p) => p.ativo !== false && p.fazCupom && !p.fazEtiqueta);
  const todasDeCupom = deCupom.length;
  const nomes = (alvos: Alvo[]) => alvos.map((a) => `${impressoras.find((p) => p.id === a.id)?.nome ?? 'impressora'}${a.vias > 1 ? ` (${a.vias} vias)` : ''}`).join(', ');

  const balcao = ler<Balcao>(valores.balcao, { pdv: false, pdvVias: 1, impressoras: [] });
  const delivery = ler<Delivery>(valores.delivery, { impressoras: [] });
  const retirada = ler<Retirada>(valores.retirada, { mesmasDoDelivery: true, impressoras: [] });
  const retiradaNaEntrega = retirada.naEntrega === true;
  const entregador = ler<MesmasOuLista>(valores.entregador, { mesmasDoDelivery: true, impressoras: [] });
  const cancelamento = ler<MesmasOuLista>(valores.cancelamento_delivery, { mesmasDoDelivery: true, impressoras: [] });
  const caixaDelivery = ler<CaixaDelivery>(valores.caixa_delivery, { impressoras: [] });
  const guardar = (doc: Documento, r: any) => aoMudar(doc, valorDaRegra(doc, r));

  const resumoBalcao =
    valores.balcao === SEM
      ? 'Sem regra: no PDV sai na impressora dele; na conta da mesa, em todas as de cupom.'
      : `Sai em: ${[balcao.pdv ? `impressora do PDV que vendeu${balcao.pdvVias > 1 ? ` (${balcao.pdvVias} vias)` : ''}` : '', nomes(balcao.impressoras)].filter(Boolean).join(', ')}.`;
  const resumoDelivery = valores.delivery === SEM ? `Sem impressora escolhida: sai em todas as de cupom (${todasDeCupom}), como hoje.` : `Sai em: ${nomes(delivery.impressoras)}.`;
  // O servidor (`enfileirarViaCliente`, a retirada "na entrega"): só a impressora de cupom do PDV que entregou ou cobrou.
  const resumoRetirada = retiradaNaEntrega
    ? 'Sai na entrega ao cliente, na impressora do PDV que clica em “Entregar” ou cobra; na chegada do pedido, nada sai no caixa.'
    : valores.retirada === SEM
      ? 'Sai ao aceitar o pedido, nas mesmas da via do delivery.'
      : retirada.impressoras.length
        ? `Sai ao aceitar o pedido, em: ${nomes(retirada.impressoras)}.`
        : `Sai ao aceitar o pedido. Sem impressora escolhida: sai em todas as de cupom (${todasDeCupom}).`;
  const resumoEntregador =
    valores.entregador === SEM ? 'Nas mesmas da via do delivery.' : entregador.impressoras.length ? `Sai em: ${nomes(entregador.impressoras)}.` : 'Sem impressora escolhida: sai no PDV que pediu ou em todas as de cupom.';
  // O servidor (`alvosDoDocumento` e `enfileirarViaCliente`, 'cancelamento_delivery'): a lista dele; senão, as da via do delivery, uma
  // via em cada; sem elas, a do "Caixa do delivery"; sem nenhuma, o caminho de sempre do comprovante.
  const resumoCancelamento = cancelamento.impressoras.length && !cancelamento.mesmasDoDelivery
    ? `Sai em: ${nomes(cancelamento.impressoras)}.`
    : delivery.impressoras.length
      ? `Sai onde sai a via do delivery, uma via em cada: ${nomes(delivery.impressoras.map((a) => ({ ...a, vias: 1 })))}.`
      : caixaDelivery.impressoras.length
        ? `A via do delivery não tem impressora escolhida: sai onde sai o papel do caixa do delivery (${nomes(caixaDelivery.impressoras)}).`
        : 'Sem impressora escolhida: nas impressoras marcadas no perfil do comprovante; sem elas, na do PC que cancelou; sem ele, nas de cupom.';
  // O servidor (`alvosDoDocumento`, 'caixa_delivery'): sem a lista, o caminho de sempre do comprovante — o perfil, o PC, as de cupom.
  const resumoCaixaDelivery =
    valores.caixa_delivery === SEM
      ? 'Sem impressora escolhida: como hoje — nas impressoras marcadas no perfil do comprovante; sem elas, na do PC que pediu; sem ele, nas de cupom.'
      : `Sai em: ${nomes(caixaDelivery.impressoras)}.`;

  if (!pode)
    return (
      <section className="space-y-3" aria-labelledby="onde-titulo">
        <h2 id="onde-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">Onde cada documento sai</h2>
        <Card className="p-4">
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
            <dt className="font-bold">Via do cliente (balcão e mesa)</dt><dd>{resumoBalcao}</dd>
            <dt className="font-bold">Via do delivery</dt><dd>{resumoDelivery}</dd>
            <dt className="font-bold">Via da retirada</dt><dd>{resumoRetirada}</dd>
            <dt className="font-bold">Comanda do entregador</dt><dd>{resumoEntregador}</dd>
            <dt className="font-bold">Cancelamento do delivery</dt><dd>{resumoCancelamento}</dd>
            <dt className="font-bold">Caixa do delivery</dt><dd>{resumoCaixaDelivery}</dd>
          </dl>
        </Card>
        <p className={`text-sm ${texto2}`}>Só o presidente e o gerente mudam onde cada documento sai.</p>
      </section>
    );

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'Venda no balcão e na mesa',
      itens: [
        {
          id: 'balcao',
          rotulo: 'Via do cliente',
          ajuda: <>Sai ao fechar a venda ou a conta da mesa. {resumoBalcao}</>,
          tipo: 'livre',
          palavras: 'balcão mesa pdv via do cliente cupom',
          desenhar: () => (
            <Marcar
              id="onde-balcao"
              rotulo="Via do cliente sai em"
              impressoras={deCupom}
              estacoes={estacoes}
              marcadas={balcao.impressoras}
              aoMudar={(l) => guardar('balcao', { ...balcao, impressoras: l })}
              extra={{
                rotulo: 'Impressora do PDV que vendeu',
                detalhe: 'na mesa, a do caixa que fechou a conta',
                ligado: balcao.pdv,
                vias: balcao.pdvVias,
                aoMudar: (ligado, n) => guardar('balcao', { ...balcao, pdv: ligado, pdvVias: n }),
              }}
            />
          ),
        },
      ],
    },
    {
      titulo: 'Delivery',
      nota: 'Pedidos do iFood, 99, cardápio e telefone, e o papel do caixa do delivery. O pedido do totem segue como hoje.',
      itens: [
        {
          id: 'delivery',
          rotulo: 'Via do delivery',
          // Sem regra, o aviso amarelo logo abaixo já diz para onde vai (não repete aqui).
          ajuda: <>Sai ao aceitar o pedido e leva o QR do entregador.{valores.delivery === SEM ? '' : ` ${resumoDelivery}`}</>,
          tipo: 'livre',
          palavras: 'delivery ifood 99 cardápio telefone via do caixa',
          desenhar: () => (
            <div className="space-y-2">
              {valores.delivery === SEM && (
                <p role="status" className="rounded-md border-l-4 border-warn bg-warn/10 px-2.5 py-1.5 text-sm text-foreground">
                  Ainda não escolhida: sai em todas as de cupom ({todasDeCupom}), como hoje.
                </p>
              )}
              <Marcar
                id="onde-delivery"
                rotulo="Via do delivery sai em"
                impressoras={deCupom}
                estacoes={estacoes}
                marcadas={delivery.impressoras}
                aoMudar={(l) => guardar('delivery', { impressoras: l })}
              />
            </div>
          ),
        },
        {
          // Pedido do dono (20/10/2026): a retirada (pedido de canal que o cliente busca no balcão) à
          // parte do delivery — ex.: na impressora do caixa, que entrega o pedido.
          id: 'retirada',
          rotulo: 'Via da retirada',
          ajuda: <>Pedido de canal para o cliente buscar no balcão, sem o QR do entregador. {resumoRetirada}</>,
          tipo: 'livre',
          palavras: 'retirada retirar buscar balcão caixa viagem takeout encomenda quando sai entrega entregar cobrar pdv',
          desenhar: () => (
            <div className="space-y-3">
              {/* QUANDO sai (24/12/2026): a escolha muda só a hora e o lugar — a lista de impressoras fica guardada para a volta. */}
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-semibold">Quando sai</legend>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  <label
                    htmlFor="onde-retirada-chegada"
                    className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', !retiradaNaEntrega ? 'border-primary bg-primary/10' : 'border-border')}
                  >
                    <input
                      id="onde-retirada-chegada"
                      type="radio"
                      name="onde-retirada-quando"
                      className="mt-1 h-4 w-4 flex-none accent-primary"
                      checked={!retiradaNaEntrega}
                      onChange={() => guardar('retirada', { mesmasDoDelivery: retirada.mesmasDoDelivery, impressoras: retirada.impressoras })}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">Na chegada do pedido</span>
                      <span className={`block text-xs ${texto2}`}>ao aceitar, como sempre</span>
                    </span>
                  </label>
                  <label
                    htmlFor="onde-retirada-entrega"
                    className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', retiradaNaEntrega ? 'border-primary bg-primary/10' : 'border-border')}
                  >
                    <input
                      id="onde-retirada-entrega"
                      type="radio"
                      name="onde-retirada-quando"
                      className="mt-1 h-4 w-4 flex-none accent-primary"
                      checked={retiradaNaEntrega}
                      onChange={() => guardar('retirada', { mesmasDoDelivery: retirada.mesmasDoDelivery, impressoras: retirada.impressoras, naEntrega: true })}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">Na entrega ao cliente</span>
                      <span className={`block text-xs ${texto2}`}>no PDV que clica em “Entregar” ou “Cobrar e entregar”</span>
                    </span>
                  </label>
                </div>
              </fieldset>
              {retiradaNaEntrega ? (
                // O que o servidor faz com a escolha (`enfileirarViaCliente`, `completaDaRetiradaEsperaOKds`), sem prometer além dele.
                <p role="note" className="rounded-md border-l-4 border-primary bg-primary/10 px-2.5 py-1.5 text-sm text-foreground">
                  A via sai na impressora de cupom do PDV que entrega ou cobra, em PDV · Balcão › Retirada / Encomendas. No PC que não é
                  um PDV com impressora de cupom ela não sai, e a tela avisa. Com um KDS do balcão que imprime ao avançar, o papel do pedido
                  inteiro também espera: sai quando o pedido avança nesse KDS (como o “Pronto” do despacho), e não na chegada.
                </p>
              ) : (
                <>
                  <label htmlFor="onde-retirada-mesmas" className="flex items-center gap-2 text-sm font-semibold">
                    <input
                      id="onde-retirada-mesmas"
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={retirada.mesmasDoDelivery}
                      onChange={(e) => guardar('retirada', e.target.checked ? null : { mesmasDoDelivery: false, impressoras: delivery.impressoras })}
                    />
                    Nas mesmas da via do delivery
                  </label>
                  {!retirada.mesmasDoDelivery && (
                    <Marcar
                      id="onde-retirada"
                      rotulo="Via da retirada sai em"
                      impressoras={deCupom}
                      estacoes={estacoes}
                      marcadas={retirada.impressoras}
                      aoMudar={(l) => guardar('retirada', { mesmasDoDelivery: false, impressoras: l })}
                    />
                  )}
                </>
              )}
            </div>
          ),
        },
        {
          id: 'entregador',
          rotulo: 'Comanda do entregador',
          ajuda: <>Sai no botão “Cupom do entregador”. {resumoEntregador}</>,
          tipo: 'livre',
          palavras: 'entregador motoboy comanda',
          desenhar: () => (
            <div className="space-y-2">
              <label htmlFor="onde-entregador-mesmas" className="flex items-center gap-2 text-sm font-semibold">
                <input
                  id="onde-entregador-mesmas"
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={valores.entregador === SEM}
                  onChange={(e) => guardar('entregador', e.target.checked ? null : { mesmasDoDelivery: false, impressoras: delivery.impressoras })}
                />
                Nas mesmas da via do delivery
              </label>
              {valores.entregador !== SEM && (
                <Marcar
                  id="onde-entregador"
                  rotulo="Comanda do entregador sai em"
                  impressoras={deCupom}
                  estacoes={estacoes}
                  marcadas={entregador.impressoras}
                  aoMudar={(l) => guardar('entregador', { mesmasDoDelivery: false, impressoras: l })}
                />
              )}
            </div>
          ),
        },
        {
          // Pedido do dono (02/01/2027): "muitos cancelamentos no delivery nao saiu comprovante na impressora". O comprovante ia com o
          // papel do caixa do delivery, no balcão; agora é um documento à parte, que por padrão sai onde sai a via do delivery.
          id: 'cancelamento_delivery',
          rotulo: 'Cancelamento do delivery',
          ajuda: (
            <>
              O comprovante do pedido de entrega cancelado: pela loja, pelo cliente no WhatsApp, pelo iFood ou pela 99. O da retirada sai
              no balcão. {resumoCancelamento}
            </>
          ),
          tipo: 'livre',
          palavras: 'cancelamento cancelado cancelar comprovante delivery entrega ifood 99 estorno',
          desenhar: () => (
            <div className="space-y-2">
              <label htmlFor="onde-cancelamento-mesmas" className="flex items-center gap-2 text-sm font-semibold">
                <input
                  id="onde-cancelamento-mesmas"
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={cancelamento.mesmasDoDelivery}
                  onChange={(e) =>
                    guardar(
                      'cancelamento_delivery',
                      e.target.checked ? null : { mesmasDoDelivery: false, impressoras: delivery.impressoras.map((a) => ({ ...a, vias: 1 })) },
                    )
                  }
                />
                Nas mesmas da via do delivery
              </label>
              {!cancelamento.mesmasDoDelivery && (
                <Marcar
                  id="onde-cancelamento"
                  rotulo="Cancelamento do delivery sai em"
                  impressoras={deCupom}
                  estacoes={estacoes}
                  marcadas={cancelamento.impressoras}
                  aoMudar={(l) => guardar('cancelamento_delivery', { mesmasDoDelivery: false, impressoras: l })}
                />
              )}
            </div>
          ),
        },
        {
          // Pedido do dono (22/12/2026): "via que cancela no pdv delivery e de fechamento no pdv delivery saia no pdv atendimento 1".
          // O caixa do delivery não tem terminal e os perfis do comprovante valem também para o balcão: por isso a lista própria.
          id: 'caixa_delivery',
          rotulo: 'Caixa do delivery',
          ajuda: (
            <>
              O fechamento do turno do caixa do delivery, o acerto do entregador e a lista dos pedidos de entrega. O cancelamento tem a
              linha dele, logo acima, e a sangria e o suprimento do delivery saem onde sai a via do delivery.
              Vale para a empresa inteira: o caixa do delivery é um só. {resumoCaixaDelivery}
            </>
          ),
          tipo: 'livre',
          palavras: 'caixa do delivery fechamento turno sangria suprimento acerto entregador',
          desenhar: () => (
            <Marcar
              id="onde-caixa-delivery"
              rotulo="Caixa do delivery sai em"
              impressoras={deCupom}
              estacoes={estacoes}
              marcadas={caixaDelivery.impressoras}
              aoMudar={(l) => guardar('caixa_delivery', { impressoras: l })}
            />
          ),
        },
      ],
    },
  ];

  return (
    <Ajustes
      id="onde"
      titulo="Onde cada documento sai"
      grupos={grupos}
      valores={valores}
      salvos={salvos}
      aoMudar={aoMudar}
      aoSalvar={aoSalvar}
      aoDescartar={aoDescartar}
      salvando={salvando}
      erro={erro}
      antes={
        <div className="space-y-2">
          <p className={`text-sm ${texto2}`}>
            Marque uma ou mais impressoras para cada documento, com as vias de cada uma. A produção sai pelo direcionamento de cada produto
            e setor, e a reimpressão sai sempre na impressora do PC que pediu.
          </p>
          {!todasDeCupom && (
            <p role="status" className="rounded-md border-l-4 border-warn bg-warn/10 px-2.5 py-1.5 text-sm text-foreground">
              Nenhuma impressora de cupom em uso: marque “Cupom do cliente” numa impressora, na parte Impressoras.
            </p>
          )}
        </div>
      }
    />
  );
}
