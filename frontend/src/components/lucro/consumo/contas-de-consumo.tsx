'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FolderOpen } from 'lucide-react';
import { apiConsumo } from '@/lib/api-lucro';
import { emReais } from '@/lib/conciliacao';
import {
  abrirPeloEndereco, comOMaisNovo, linhasDoConsumo, oQueOPedidoAbre, relogioDaLoja, resumoDoRelogio,
  type AbertoNoConsumo, type LinhaDoConsumo, type PedeNoConsumo, type RelogioNaTela, type TelaDoConsumo,
} from '@/lib/contas-de-consumo';
import { irParaALojaDoEndereco } from '@/lib/loja-do-endereco';
import { TOM_DA_FAIXA } from '@/lib/taxas-do-vale';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { GavetaDosAjustes } from '../ajustes-do-lucro';
import { LINK_DE_BOTAO, LinhaDoQuadro, Valor } from '../pecas';
import { GavetaDaInternet } from './gaveta-da-internet';
import { GavetaDoConsumo } from './gaveta-do-consumo';
import { GavetaDoRelogio } from './gaveta-do-relogio';

// FINANCEIRO › CONTAS DE CONSUMO (fase LP4; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-11 a LP-13): a luz, a água, o gás e a
// internet de cada loja, e por que a conta mudou. O gerente vê a loja dele, manda as fotos do relógio e olha o que está gastando: nenhum valor em
// reais chega a ele. `/financeiro?consumo=contas` abre a aba; `?consumo=relogio&loja=<id>` (ou luz, agua, gas, internet), já na gaveta.

const ID_DA_LISTA = 'consumo-titulo';
const FALHA = 'Não consegui ler as contas de consumo agora.';

/** Enquanto a porta não respondeu, a página não espera por ela. */
export function AbaDoConsumo({ ligado, presidente }: { ligado: boolean | null; presidente: boolean }) {
  return ligado ? <ContasDeConsumo presidente={presidente} /> : <Lendo />;
}

const Lendo = () => (
  <div aria-busy="true">
    <p className="sr-only" role="status">
      Carregando as contas de consumo…
    </p>
    <SkeletonList rows={4} />
  </div>
);

function ContasDeConsumo({ presidente }: { presidente: boolean }) {
  const [loja, setLoja] = useState('');
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura(() => apiConsumo.tela(loja), vez, FALHA);
  const t = l.tipo === 'ok' ? l.v : null;
  if (l.tipo === 'lendo') return <Lendo />;
  if (l.tipo === 'erro' || !t?.vista)
    return (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : FALHA} tentar={carregar} />
      </Card>
    );
  return (
    <div className="space-y-4" data-parte="contas-de-consumo">
      {l.velha && (
        <Card className="p-3">
          <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <ATela
        t={t}
        presidente={presidente && t.vista === 'presidente'}
        loja={loja}
        aoMudarLoja={(nova) => {
          setLoja(nova);
          setVez((n) => n + 1);
        }}
        aoReler={() => setVez((n) => n + 1)}
      />
    </div>
  );
}

function ATela({ t, presidente, loja, aoMudarLoja, aoReler }: { t: TelaDoConsumo; presidente: boolean; loja: string; aoMudarLoja: (loja: string) => void; aoReler: () => void }) {
  const [aberto, setAberto] = useState<AbertoNoConsumo | null>(null);
  const [ajustes, setAjustes] = useState(false);
  const [mandado, setMandado] = useState<RelogioNaTela | null>(null);
  const irPara = useLevarOFoco();
  const abriu = useRef(false);
  useEffect(() => {
    if (abriu.current) return;
    abriu.current = true;
    // O aviso do Mister que é de uma loja abre nela: a troca do seletor recarrega a página, e a gaveta abre depois.
    if (irParaALojaDoEndereco()) return;
    setAberto(abrirPeloEndereco(window.location.search, t));
  }, [t]);

  const relogios = comOMaisNovo(t.relogios, mandado);
  const linhas = linhasDoConsumo(t);
  const varias = t.lojas.length > 1;
  const fechar = () => setAberto(null);
  const daLoja = <T extends { unidadeId: string }>(xs: readonly T[], unidadeId: string) => xs.find((x) => x.unidadeId === unidadeId);
  const conta = aberto?.qual === 'conta' ? t.contas.find((c) => c.chave === aberto.alvo) : undefined;
  const internet = aberto?.qual === 'internet' ? daLoja(t.internet, aberto.alvo) : undefined;
  const lojaDoRelogio = aberto?.qual === 'relogio' ? daLoja(t.internet, aberto.alvo) : undefined;
  const doRelogio = conta && relogioDaLoja(relogios, conta.unidadeId);
  const comBranca = t.contas.find((c) => c.branca);

  return (
    <>
      {(varias || presidente) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {varias && (
            <div className="min-w-0 max-w-full">
              <Filtros emLinha>
                <FiltroSelect id="consumo-loja" rotulo="Loja" todos="Todas as lojas" opcoes={t.lojas.map((x) => ({ v: x.id, rotulo: x.nome }))} valor={loja} aoMudar={aoMudarLoja} />
              </Filtros>
            </div>
          )}
          {presidente && (
            <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setAjustes(true)}>
              Ajustes
            </Button>
          )}
        </div>
      )}
      <Faixa tom={TOM_DA_FAIXA[t.faixa.tom]} titulo={t.faixa.titulo}>
        {t.faixa.texto}
      </Faixa>
      <Bloco titulo="O que pede você">
        {t.pede.length === 0 ? (
          <p className="text-sm">Nada pede você agora.</p>
        ) : (
          <ol className="divide-y divide-border">
            {t.pede.map((p, i) => (
              <LinhaDoQuadro key={`${p.tipo}-${p.alvo}-${p.titulo}`} n={i + 1} titulo={p.titulo} texto={p.texto}>
                <BotaoDoPedido p={p} t={t} aoAbrir={setAberto} />
              </LinhaDoQuadro>
            ))}
          </ol>
        )}
      </Bloco>
      <section aria-labelledby={ID_DA_LISTA} className="space-y-3">
        <TituloLista id={ID_DA_LISTA} titulo="Luz, água, gás e internet" total={linhas.length} mostrando={linhas.length} um="conta" varios="contas" />
        <ListaDados<LinhaDoConsumo>
          legenda="As contas de consumo, com o que mudou em cada uma"
          linhas={linhas}
          chave={(x) => x.chave}
          nome={(x) => (varias ? `${x.nome}, ${x.loja}` : x.nome)}
          colunas={[
            { titulo: 'Conta', classe: 'min-w-36', celula: (x) => <NomeComApoio nome={x.nome} apoio={[varias ? x.loja : null, x.mes].filter(Boolean).join(' · ')} /> },
            { titulo: 'Consumo', classe: 'min-w-32', celula: (x) => x.consumo ?? <span className={texto2}>Sem consumo</span> },
            ...(presidente ? [{ titulo: 'Valor', celula: (x: LinhaDoConsumo) => (x.centavos === null ? <span className={texto2}>Não informado</span> : <Valor>{emReais(x.centavos)}</Valor>) }] : []),
            { titulo: 'O que mudou', classe: 'min-w-56', inteira: true, celula: (x) => <span className="break-words">{x.texto}</span> },
            {
              titulo: 'Situação',
              classe: 'min-w-32',
              celula: (x) => (
                <Selo tom={x.situacao.tom} quebrar>
                  {x.situacao.rotulo}
                </Selo>
              ),
            },
          ]}
          acoes={(x) => (x.abre ? [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: () => setAberto(x.abre) }] : [])}
        />
      </section>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Bloco titulo="O relógio da água">
          <ul className="divide-y divide-border">
            {t.internet.map((x) => {
              const r = relogioDaLoja(relogios, x.unidadeId);
              const resumo = r && resumoDoRelogio(r);
              const podeAbrir = !!r || presidente;
              return (
                <li key={x.unidadeId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 text-sm first:pt-0 last:pb-0">
                  <span className="min-w-0 flex-1 basis-56">
                    {varias && <b className="block break-words">{x.loja}</b>}
                    <span className="block break-words">{resumo ? `${resumo.titulo}.` : 'Nenhuma noite medida ainda.'}</span>
                  </span>
                  {podeAbrir && (
                    <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal" aria-label={`${r ? 'Ver o relógio da água' : 'Pedir as duas fotos do relógio'}, ${x.loja}`} onClick={() => setAberto({ qual: 'relogio', alvo: x.unidadeId })}>
                      {r ? 'Ver' : 'Pedir as duas fotos'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className={`break-words text-sm ${texto2}`}>Uma foto ao fechar e outra ao abrir mostram se correu água com a loja vazia.</p>
        </Bloco>
        {presidente && (
          <Bloco titulo="No radar">
            <ul className="divide-y divide-border text-sm">
              <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0">
                <span className="min-w-0 flex-1 basis-56">
                  <b className="block break-words">Tarifa branca</b>
                  <span className="block break-words">Mais barata à noite e no fim de semana, e cara no começo da noite.</span>
                </span>
                {comBranca ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setAberto({ qual: 'conta', alvo: comBranca.chave })}>
                    Ver a conta
                  </Button>
                ) : (
                  <span className={`break-words ${texto2}`}>Faço a conta quando a energia da conta de luz estiver separada.</span>
                )}
              </li>
              <li className="py-3 last:pb-0">
                <b className="block break-words">Escolher de quem comprar a energia</b>
                <span className="block break-words">Pode a partir de 25/11/2027.</span>
              </li>
            </ul>
          </Bloco>
        )}
      </div>
      {conta && (
        <GavetaDoConsumo
          key={conta.chave}
          c={conta}
          horarios={t.horariosDaBranca}
          presidente={presidente}
          voltarPara={ID_DA_LISTA}
          relogio={conta.tipo === 'agua' && (doRelogio || presidente) ? (doRelogio ? `${resumoDoRelogio(doRelogio).titulo}.` : 'Nenhuma noite medida ainda. Duas fotos mostram se há vazamento.') : null}
          aoVerORelogio={() => setAberto({ qual: 'relogio', alvo: conta.unidadeId })}
          aoFechar={fechar}
          aoReler={aoReler}
        />
      )}
      {internet && <GavetaDaInternet key={internet.unidadeId} i={internet} hoje={t.hoje} presidente={presidente} voltarPara={ID_DA_LISTA} aoFechar={fechar} aoReler={aoReler} />}
      {lojaDoRelogio && (
        <GavetaDoRelogio
          key={lojaDoRelogio.unidadeId}
          r={relogioDaLoja(relogios, lojaDoRelogio.unidadeId)}
          unidadeId={lojaDoRelogio.unidadeId}
          loja={lojaDoRelogio.loja}
          presidente={presidente}
          voltarPara={ID_DA_LISTA}
          aoFechar={fechar}
          aoMandar={(r) => {
            setMandado(r);
            aoReler();
          }}
          aoReler={aoReler}
        />
      )}
      {ajustes && (
        <GavetaDosAjustes
          aoSalvo={aoReler}
          aoFechar={() => {
            setAjustes(false);
            irPara(ID_DA_LISTA);
          }}
          voltarPara={ID_DA_LISTA}
        />
      )}
    </>
  );
}

/** A conta que não chegou se guarda em Vencimentos; o aparelho queimado segue em Manutenção; o resto abre aqui. */
function BotaoDoPedido({ p, t, aoAbrir }: { p: PedeNoConsumo; t: TelaDoConsumo; aoAbrir: (a: AbertoNoConsumo) => void }) {
  if (p.tipo === 'nao_chegou')
    return (
      <Link href="/vencimentos" className={LINK_DE_BOTAO} aria-label={`Guardar a conta: ${p.titulo}`}>
        Guardar a conta
      </Link>
    );
  if (p.tipo === 'aparelho')
    return (
      <Link href={`/manutencao?parte=luz&abrir=${encodeURIComponent(p.alvo)}`} className={LINK_DE_BOTAO} aria-label={`Ver em Manutenção: ${p.titulo}`}>
        Ver em Manutenção
      </Link>
    );
  const abre = oQueOPedidoAbre(p, t);
  if (!abre) return null;
  return (
    <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal" aria-label={`${p.tipo === 'fotos' ? 'Mandar as fotos' : 'Ver'}: ${p.titulo}`} onClick={() => aoAbrir(abre)}>
      {p.tipo === 'fotos' ? 'Mandar as fotos' : 'Ver'}
    </Button>
  );
}
