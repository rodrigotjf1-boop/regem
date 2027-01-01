'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, Send } from 'lucide-react';
import { getUnidadeAtual, handleApiError, podePerm, setUnidadeAtual } from '@/lib/api';
import { apiAssistentes } from '@/lib/api-assistentes';
import {
  oQueFalta, ondeSePreenche, podePreencher, quandoOlhar, SITUACOES, situacaoDoFato, visitas, type CardapioDosAssistentes, type CartaoDosAssistentes, type FatoNaTela, type ItemDaVitrine, type PedidoDoGerente,
  type SituacaoDoFato,
} from '@/lib/assistentes-de-ia';
import { fraseDoAviso } from '@/lib/leitura-guardada';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, SituacoesContadas, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';

// A GAVETA DO CARTÃO "ASSISTENTES DE IA": o que os gerentes pediram, o que os assistentes encontram, quem chegou por um deles e a chave de cada
// cardápio. O valor certo é sempre o do cadastro do Regem; nada aqui vem de uma página lida.

type Props = {
  c: CartaoDosAssistentes;
  aviso: 'desatualizado' | 'a_conferir' | null;
  aoTentarDeNovo: () => void;
  aoMudar: () => void;
  aoFechar: () => void;
  aoAbrirHorarios: () => void;
};

export function GavetaDosAssistentes({ c, aviso, aoTentarDeNovo, aoMudar, aoFechar, aoAbrirHorarios }: Props) {
  const router = useRouter();
  const [tirar, setTirar] = useState<CardapioDosAssistentes | null>(null);
  const [indo, setIndo] = useState('');
  const ocupado = useRef(false);

  /** Uma ação por vez; a tela relê depois, também quando não deu: pode ter mudado por outra pessoa. */
  async function fazer(qual: string, chamar: () => Promise<string>, falha: string): Promise<boolean> {
    if (ocupado.current) return false;
    ocupado.current = true;
    setIndo(qual);
    try {
      toast.success(await chamar());
      return true;
    } catch (e) {
      toast.error(handleApiError(e, falha), 9000);
      return false;
    } finally {
      ocupado.current = false;
      setIndo('');
      aoMudar();
    }
  }
  const preencher = (f: Pick<FatoNaTela, 'item' | 'muda'>) => {
    aoFechar();
    if (f.muda === 'horarios') aoAbrirHorarios();
    else router.push(ondeSePreenche(f).rota);
  };
  const pedir = (item: ItemDaVitrine) =>
    fazer(
      `pedir:${item}`,
      async () => ((await apiAssistentes.pedir(item)).repetido ? 'Você já tinha pedido. O presidente ainda não respondeu.' : 'Pedido feito ao presidente.'),
      'Não consegui fazer o pedido agora.',
    );
  const ligar = (k: CardapioDosAssistentes, leem: boolean) =>
    fazer(
      `leem:${k.id}`,
      async () => {
        await apiAssistentes.mudar(k.id, leem);
        return leem ? 'Os assistentes podem ler o cardápio de novo.' : 'O cardápio saiu dos assistentes.';
      },
      'Não consegui mudar agora.',
    );
  const noAr = c.cardapios.filter((k) => k.ativo);

  return (
    <Gaveta larga titulo="Assistentes de IA" aoFechar={aoFechar} fecharNoFundo>
      <div className="space-y-6">
        <p className={`text-sm ${texto2}`}>O ChatGPT, o Muse, da Meta, e os outros respondem sobre a sua loja com o que leem na página do cardápio. Ela sai do seu cadastro.</p>
        {aviso && (
          <Faixa tom="aviso">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 flex-1 basis-60 break-words">{fraseDoAviso(aviso, 'cartão dos assistentes')}</p>
              <Button type="button" size="sm" variant="outline" onClick={aoTentarDeNovo}>
                Tentar de novo
              </Button>
            </div>
          </Faixa>
        )}
        {!noAr.length && (
          <Faixa tom="neutro" titulo="O cardápio digital está desligado">
            Sem ele não há página para os assistentes lerem.
          </Faixa>
        )}
        {noAr
          .filter((k) => !k.leem)
          .map((k) => (
            <Faixa key={k.id} tom="aviso" titulo={`Os assistentes não leem o cardápio${c.cardapios.length > 1 ? ` (${k.loja})` : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-1 basis-60 break-words">A página está fora das buscas. Quem tem o link continua abrindo.</p>
                {c.presidente && (
                  <Button type="button" size="sm" disabled={!!indo} onClick={() => void ligar(k, true)}>
                    {indo === `leem:${k.id}` ? 'Ligando…' : 'Ligar'}
                  </Button>
                )}
              </div>
            </Faixa>
          ))}
        <OsPedidos c={c} indo={indo} aoResponder={(p, situacao) =>
          void fazer(
            `pedido:${p.id}`,
            async () => {
              await apiAssistentes.responder(p.id, situacao);
              return situacao === 'feito' ? 'Pedido resolvido.' : 'Pedido fechado por agora.';
            },
            'Não consegui responder ao pedido agora.',
          )
        } />
        {noAr.length > 0 && <OQueEncontram c={c} indo={indo} aoPreencher={preencher} aoPedir={(item) => void pedir(item)} />}
        <QuemChegou c={c} />
        {noAr.length > 0 && (
          <Secao titulo="Deixar os assistentes lerem o cardápio">
            <ul className="divide-y divide-border">
              {noAr.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-56">
                    <b className="block break-words">{k.loja}</b>
                    <span className="block break-words">{k.leem ? 'Ligado: a página diz a eles o horário, o endereço, os pratos e os preços.' : 'Desligado: a página está fora das buscas.'}</span>
                  </div>
                  {c.presidente ? (
                    k.leem ? (
                      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => setTirar(k)}>
                        Tirar dos assistentes
                      </Button>
                    ) : (
                      <Button type="button" size="sm" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void ligar(k, true)}>
                        Ligar de novo
                      </Button>
                    )
                  ) : (
                    <span className={texto2}>Quem muda é o presidente.</span>
                  )}
                </li>
              ))}
            </ul>
          </Secao>
        )}
      </div>
      {tirar && (
        <Dialogo
          titulo="Tirar o cardápio dos assistentes?"
          aoFechar={() => setTirar(null)}
          rodape={
            <>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial disabled={!!indo} onClick={() => setTirar(null)}>
                Manter
              </Button>
              <Button type="button" className={BOTAO_DO_PE} disabled={!!indo} onClick={() => void ligar(tirar, false).then((feito) => feito && setTirar(null))}>
                {indo ? 'Um instante…' : 'Tirar dos assistentes'}
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              A página do cardápio de <b>{tirar.loja}</b> pede para sair das buscas e perde os dados que os assistentes leem. O Google também deixa de mostrar.
            </p>
            <p>Quem tem o link continua abrindo e pedindo. Nada muda no iFood, na 99 nem no atendente.</p>
            <p className={texto2}>Volta quando você ligar de novo; os buscadores demoram dias para ler outra vez.</p>
          </div>
        </Dialogo>
      )}
    </Gaveta>
  );
}

function OsPedidos({ c, indo, aoResponder }: { c: CartaoDosAssistentes; indo: string; aoResponder: (p: PedidoDoGerente, situacao: 'feito' | 'agora_nao') => void }) {
  if (!c.pedidos.length) return null;
  // Cada loja se acerta com ela no topo da tela: trocar recarrega, como o seletor de lojas faz, e volta aqui.
  const irParaALoja = (loja: string) => {
    setUnidadeAtual(loja);
    window.location.assign('/delivery/configuracoes?aba=integracoes&ver=assistentes');
  };
  return (
    <Secao titulo={c.presidente ? 'Os gerentes pediram' : 'O que você pediu ao presidente'}>
      <ul className="divide-y divide-border">
        {c.pedidos.map((p) => {
          const daqui = !getUnidadeAtual() || getUnidadeAtual() === p.unidadeId;
          return (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-56">
                <b className="block break-words">{p.nome}</b>
                <span className="block break-words">{c.presidente ? `${p.quem}, da ${p.loja}` : p.loja}</span>
              </div>
              {c.presidente && (
                <div className="flex flex-wrap items-center gap-2">
                  {!daqui && (
                    <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => irParaALoja(p.unidadeId)}>
                      Abrir a loja
                    </Button>
                  )}
                  <Button type="button" size="sm" className={BOTAO_DO_PE} disabled={!!indo} aria-label={`Já acertei: ${p.nome}, ${p.loja}`} onClick={() => aoResponder(p, 'feito')}>
                    Já acertei
                  </Button>
                  <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={!!indo} aria-label={`Agora não: ${p.nome}, ${p.loja}`} onClick={() => aoResponder(p, 'agora_nao')}>
                    Agora não
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Secao>
  );
}

function OQueEncontram({ c, indo, aoPreencher, aoPedir }: { c: CartaoDosAssistentes; indo: string; aoPreencher: (f: FatoNaTela) => void; aoPedir: (item: ItemDaVitrine) => void }) {
  const [sit, setSit] = useState<SituacaoDoFato | null>(null);
  const [busca, setBusca] = useState('');
  const procura = semAcento(busca.trim());
  const varias = new Set(c.fatos.map((f) => f.loja)).size > 1;
  const base = c.fatos.filter((f) => !procura || semAcento(`${f.nome} ${f.loja} ${f.noRegem}`).includes(procura));
  const opcoes = SITUACOES.filter((s) => s.id === sit || c.fatos.some((f) => f.situacao === s.id)).map((s) => ({ ...s, n: base.filter((f) => f.situacao === s.id).length }));
  const linhas = sit ? base.filter((f) => f.situacao === sit) : base;
  const certo = c.fatos.length > 0 && c.contagem.certo === c.contagem.todos;
  const mexeNoCardapio = podePerm('cadastros');
  const id = 'assistentes-encontram';
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-border pt-4">
      <TituloLista id={id} titulo="O que eles encontram" total={c.fatos.length} mostrando={linhas.length} um="item" varios="itens" />
      {certo && (
        <Faixa tom="ok" titulo="Nada para preencher">
          A página diz tudo isto do jeito que está no seu cadastro.
        </Faixa>
      )}
      <p className={`text-sm ${texto2}`}>
        O Google ainda não está ligado. Sem ele, confiro só a página do cardápio, que sai do Regem. {quandoOlhar(c.proxima)}
      </p>
      <SituacoesContadas
        todas={{ rotulo: 'Todos', n: base.length }}
        opcoes={opcoes.map((o) => ({ rotulo: o.aba, n: o.n, tom: o.tom === 'aviso' || o.tom === 'critico' ? o.tom : undefined }))}
        valor={opcoes.findIndex((o) => o.id === sit)}
        aoMudar={(i) => setSit(i < 0 ? null : opcoes[i].id)}
      />
      <Filtros>
        <FiltroBusca id="assistentes-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar por horário, telefone, alérgenos" />
      </Filtros>
      {linhas.length === 0 ? (
        <Vazio
          aoLimpar={() => {
            setSit(null);
            setBusca('');
          }}
        />
      ) : (
        <ListaDados
          legenda="O que os assistentes encontram na página do cardápio"
          linhas={linhas}
          chave={(f) => f.id}
          nome={(f) => (varias ? `${f.nome}, ${f.loja}` : f.nome)}
          colunas={[
            { titulo: 'O quê', classe: 'min-w-40', celula: (f) => <NomeComApoio nome={f.nome} apoio={varias ? f.loja : undefined} /> },
            {
              titulo: 'No Regem',
              classe: 'min-w-56',
              inteira: true,
              celula: (f) => {
                const falta = oQueFalta(f);
                return (
                  <span className="block space-y-1 break-words">
                    <span className="block">{f.noRegem}</span>
                    {falta && <span className={`block text-xs ${texto2}`}>{falta}</span>}
                    {f.situacao === 'preencher' && <span className={`block text-xs ${texto2}`}>Em {ondeSePreenche(f).caminho}.</span>}
                  </span>
                );
              },
            },
            {
              titulo: 'Situação',
              celula: (f) => {
                const s = situacaoDoFato(f.situacao);
                return <Selo tom={s.tom}>{s.chip}</Selo>;
              },
            },
          ]}
          acoes={(f) =>
            f.situacao !== 'preencher'
              ? []
              : podePreencher(f, c.presidente, mexeNoCardapio)
                ? [{ rotulo: 'Preencher', icone: Pencil, tom: 'primaria' as const, aoClicar: () => aoPreencher(f) }]
                : [{ rotulo: 'Pedir ao presidente', icone: Send, aoClicar: () => aoPedir(f.item), ocupada: () => !!indo }]
          }
        />
      )}
    </section>
  );
}

/** Quantos abriram o cardápio vindos de um assistente. A tabela só tem o dia, a loja, o assistente e o número. */
function QuemChegou({ c }: { c: CartaoDosAssistentes }) {
  const { total, dias, por } = c.chegou;
  const maior = Math.max(1, ...por.map((x) => x.quantos));
  return (
    <Secao titulo="Quem chegou por um assistente">
      {total === 0 ? (
        <p className="text-sm">Ninguém nos últimos {dias} dias.</p>
      ) : (
        <>
          <p className="text-sm">
            Em {dias} dias, {visitas(total)} ao cardápio.
          </p>
          <ul className="space-y-2">
            {por.map((x) => (
              <li key={x.assistente} className="text-sm">
                <span className="flex flex-wrap justify-between gap-x-3">
                  <span className="min-w-0 break-words font-semibold">{x.nome}</span>
                  <span className="font-mono">{visitas(x.quantos)}</span>
                </span>
                <span className="mt-1 block h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, Math.round((x.quantos / maior) * 100))}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={`text-sm ${texto2}`}>Só conto quem chega com a origem no link. Não guardo quem foi, nem o que pediu.</p>
    </Secao>
  );
}
